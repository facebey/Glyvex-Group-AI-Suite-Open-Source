use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, State, WindowEvent,
};

const MAX_ATTEMPTS: u32 = 3;
const HEALTH_DEADLINE: Duration = Duration::from_secs(120);
const POLL_INTERVAL: Duration = Duration::from_secs(1);
const RETRY_DELAY: Duration = Duration::from_secs(2);

/// Puerto con el que se lanza el sidecar. Siempre 7981: la webview vive en
/// `http://127.0.0.1:<puerto>` y `localStorage` es POR ORIGEN — si release
/// usaba 0 (puerto aleatorio por el SO), cada arranque era un origen nuevo y
/// el tema/onboarding/cualquier preferencia en localStorage no persistía
/// (PERS-1). Si 7981 está ocupado, `main.py` prueba 7982…7990 y solo a
/// último recudo queda en dinámico. El puerto final lo reporta el backend
/// con el marker `#PORT_ASSIGNED:<puerto>#`.
const SPAWN_PORT: u16 = 7981;

/// Payload del evento "sidecar-state" que la UI suscribe.
#[derive(Clone, serde::Serialize)]
struct SidecarEvent {
    state: String,
    attempt: u32,
    url: Option<String>,
    message: Option<String>,
}

/// Estado del proceso sidecar (glyvex-backend.exe) compartido entre el
/// thread de ciclo de vida, el comando de reintento y el shutdown.
#[derive(Default)]
struct SidecarState {
    child: Mutex<Option<Child>>,
    /// true mientras un thread de ciclo de vida está corriendo (evita
    /// arranques dobles al abrir varias ventanas o reintentos en cadena).
    active: AtomicBool,
    /// Puerto real del backend, reportado por el marker
    /// `#PORT_ASSIGNED:<puerto>#` del stdout del sidecar.
    /// `None` hasta que llega el primer marker.
    port: Mutex<Option<u16>>,
    /// true cuando la última verificación /api/health pasó (y hasta que el
    /// sidecar muere). Es la puerta del redirect del frontend: solo IPC,
    /// sin fetch cross-origin del webview (CORS/mixed-content fuera del
    /// camino crítico).
    healthy: AtomicBool,
    /// SEC2-22: handle del Job Object al que pertenece el sidecar (solo
    /// Windows; ver attach_kill_on_job). Guardar aqui es lo que mantiene el
    /// job vivo mientras la shell vive — y lo que hace que el SO mate al
    /// backend cuando la shell muere de forma abrupta.
    #[cfg(windows)]
    job: Mutex<Option<JobHandle>>,
}

fn emit_state(
    app: &AppHandle,
    state: &str,
    attempt: u32,
    url: Option<&str>,
    message: Option<String>,
) {
    let _ = app.emit(
        "sidecar-state",
        SidecarEvent {
            state: state.to_string(),
            attempt,
            url: url.map(str::to_string),
            message,
        },
    );
}

fn health_ok(port: u16) -> bool {
    let url = format!("http://127.0.0.1:{port}/api/health");
    // ureq 3: el timeout global (equivalente al .timeout() de ureq 2) se
    // configura a traves del builder de Config; el JSON se lee del Body.
    let Ok(mut resp) = ureq::get(&url)
        .config()
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .call()
    else {
        return false;
    };
    let Ok(v) = resp.body_mut().read_json::<serde_json::Value>() else {
        return false;
    };
    v.get("status").and_then(|s| s.as_str()) == Some("ok")
}

/// Orden de búsqueda del sidecar:
/// 1. `GLYVEX_BACKEND_EXE` (test/debug: apuntar a un bundle ya construido).
/// 2. Solo en debug: el bundle del repo en `backend/dist/glyvex-backend/`
///    (lo que genera `build.ps1`), resuelto desde la ruta del propio exe
///    (target/debug -> src-tauri -> raíz del repo). Va antes que
///    `resource_dir` porque la copia de resources que tauri-cli hace en dev
///    (target/debug) puede romper el layout onedir de PyInstaller
///    (`_internal/` aplastado).
/// 3. `resource_dir()/glyvex-backend/` y `resource_dir()/resources/glyvex-backend/`
///    (release NSIS: el bundler instala cada resource preservando su path
///    relativo a src-tauri — en Windows resource_dir es el dir del exe —,
///    y el bundle vive en `src-tauri/resources/` (junction a backend/dist)).
/// Nombre del binario sidecar segun plataforma (sin .exe en Linux).
fn sidecar_bin_name() -> &'static str {
    if cfg!(windows) { "glyvex-backend.exe" } else { "glyvex-backend" }
}

fn resolve_backend_exe(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("GLYVEX_BACKEND_EXE") {
        let pb = PathBuf::from(p);
        if pb.exists() {
            return Some(pb);
        }
    }
    #[cfg(debug_assertions)]
    {
        if let Ok(exe) = std::env::current_exe() {
            let root = exe
                .parent()
                .and_then(Path::parent) // target
                .and_then(Path::parent) // src-tauri
                .and_then(Path::parent); // raíz del repo
            if let Some(root) = root {
                let cand = root
                    .join("backend")
                    .join("dist")
                    .join("glyvex-backend")
                    .join(sidecar_bin_name());
                if cand.exists() {
                    return Some(cand);
                }
            }
        }
    }
    if let Ok(rd) = app.path().resource_dir() {
        for sub in ["glyvex-backend", "resources/glyvex-backend"] {
            let cand = rd.join(sub).join(sidecar_bin_name());
            if cand.exists() {
                return Some(cand);
            }
        }
    }
    None
}

fn spawn_backend(exe: &Path) -> std::io::Result<Child> {
    // GLYVEX_STDOUT_PIPE=1: el hook del bundle deja stdout en la pipe
    // (solo stderr va al log) para que podamos leer el marker de puerto.
    // GLYVEX_NO_BROWSER: la ventana la da la shell, el backend no abre
    // navegador. GLYVEX_HOST fijo: app local, sin autenticación.
    let mut cmd = Command::new(exe);
    cmd.env("GLYVEX_PORT", SPAWN_PORT.to_string())
        .env("GLYVEX_HOST", "127.0.0.1")
        .env("GLYVEX_NO_BROWSER", "1")
        .env("GLYVEX_STDOUT_PIPE", "1")
        // El bootstrap de la shell (tauri://localhost) hace un fetch
        // cross-origin a /api/health antes de redirigir: sin este origen
        // CORS bloquea el fetch y la espera se extiende al fallback.
        .env(
            "GLYVEX_CORS_ORIGINS",
            "https://tauri.localhost,tauri://localhost",
        )
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW).spawn()
    }
    #[cfg(not(windows))]
    {
        cmd.spawn()
    }
}

/// SEC2-22: handle del Job Object que mantiene al sidecar. Cerrar el último
/// handle (Drop — incluso cuando el proceso de la shell muere por crash o por
/// el Administrador de tareas) hace que Windows termine TODOS los procesos del
/// job: el backend y sus nietos (llama-server lanzado desde M2) no quedan
/// huérfanos. El cierre normal sigue pasando por kill_sidecar.
#[cfg(windows)]
struct JobHandle(isize);

#[cfg(windows)]
impl Drop for JobHandle {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0 as *mut core::ffi::c_void);
        }
    }
}

/// SEC2-22: asigna el sidecar recién lanzado a un Job Object anónimo con
/// `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. Devuelve None si algo falla (el
/// sidecar sigue funcionando con el cierre duro de siempre: esto no es
/// motivo para abortar el arranque). El job cubre también a los procesos
/// que el backend cree después, así que llama-server hereda la garantía.
#[cfg(windows)]
fn attach_kill_on_job(child: &Child) -> Option<JobHandle> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        SetInformationJobObject,
    };
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return None;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let limits_ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        // Child expone su handle de proceso por AsRawHandle; el job mata a ese
        // proceso y a todos los que heredaron el job (los nietos del backend).
        let assigned = AssignProcessToJobObject(job, child.as_raw_handle());
        // BOOL en windows-sys es i32: 0 = fallo.
        if limits_ok == 0 || assigned == 0 {
            CloseHandle(job);
            return None;
        }
        Some(JobHandle(job as isize))
    }
}

/// Extrae el puerto de una línea del stdout del sidecar. El backend imprime
/// `#PORT_ASSIGNED:<puerto>#` justo antes de levantar uvicorn.
fn parse_port_marker(line: &str) -> Option<u16> {
    let rest = line.trim().strip_prefix("#PORT_ASSIGNED:")?;
    let digits = rest.split('#').next()?;
    digits.trim().parse().ok()
}

fn kill_sidecar(state: &SidecarState) {
    state.healthy.store(false, Ordering::SeqCst);
    *state.port.lock().unwrap() = None;
    if let Some(mut child) = state.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// MON-3: antes de matar el sidecar, pedirle al backend que devuelva los
/// ventiladores de GPU a su estado previo. `kill_sidecar` es un kill duro
/// (TerminateProcess): el shutdown de FastAPI no llega a correr y el fan
/// quedaría manual para siempre — el reporte de usuarios post-cierre que
/// motivó el feature. Hay que llamarlo ANTES de kill_sidecar porque este
/// borrea el puerto. Best-effort: backend muerto o sin respuesta no frena
/// el cierre; del lado backend es idempotente (solo escribe si hay baseline).
fn restore_fans_before_exit(state: &SidecarState) {
    let port = match state.port.lock() {
        Ok(guard) => *guard,
        Err(_) => None,
    };
    let Some(port) = port else { return };
    let url = format!("http://127.0.0.1:{port}/api/metrics/gpu/fan/restore-all");
    // POST sin cuerpo: en ureq 3 es explicito con send_empty().
    let _ = ureq::post(&url)
        .config()
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .send_empty();
}

/// Arranca el ciclo de vida del sidecar en su propio thread: spawn →
/// poll /api/health → reintento hasta MAX_ATTEMPTS → estado final por
/// evento. Devuelve false si ya hay un ciclo corriendo.
fn start_sidecar(app: AppHandle) -> bool {
    if !app.state::<SidecarState>().active.compare_exchange(
        false,
        true,
        Ordering::SeqCst,
        Ordering::SeqCst,
    )
    .is_ok()
    {
        return false;
    }
    thread::spawn(move || {
        let state = app.state::<SidecarState>();
        let _ = run_lifecycle(&app, &state);
        // Al salir del ciclo (running o error final) libera el flag para
        // que un reintento manual pueda re-arrancar.
        state.active.store(false, Ordering::SeqCst);
    });
    true
}

fn run_lifecycle(app: &AppHandle, state: &SidecarState) -> Result<(), String> {
    let exe = match resolve_backend_exe(app) {
        Some(exe) => exe,
        None => {
            emit_state(
                app,
                "error",
                0,
                None,
                Some(format!("Sidecar no encontrado: backend/dist/glyvex-backend/{}", sidecar_bin_name())),
            );
            return Err("sidecar no encontrado".into());
        }
    };

    let mut last_error = String::new();
    for attempt in 1..=MAX_ATTEMPTS {
        emit_state(
            app,
            "starting",
            attempt,
            None,
            if attempt > 1 { Some("reintentando…".into()) } else { None },
        );

        let mut child = match spawn_backend(&exe) {
            Ok(c) => c,
            Err(e) => {
                last_error = format!("no se pudo lanzar el sidecar: {e}");
                continue;
            }
        };
        // SEC2-22: asignar el job inmediatamente despues del spawn, antes de
        // guardar el child. El cierre normal sigue viniendo de kill_sidecar;
        // el job solo entra en juego si la shell muere sin correr su shutdown.
        #[cfg(windows)]
        {
            *state.job.lock().unwrap() = attach_kill_on_job(&child);
        }
        // El reader de stdout consume el marker de puerto (y desaloja la
        // pipe, que si no se lee se satura y el sidecar bloquea al escribir
        // logs de uvicorn).
        let stdout = child.stdout.take();
        *state.child.lock().unwrap() = Some(child);
        if let Some(stdout) = stdout {
            let app_clone = app.clone();
            thread::spawn(move || {
                let st = app_clone.state::<SidecarState>();
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    if let Some(port) = parse_port_marker(&line) {
                        let mut guard = st.port.lock().unwrap();
                        if guard.is_none() {
                            *guard = Some(port);
                        }
                    }
                }
            });
        }

        let deadline = Instant::now() + HEALTH_DEADLINE;
        let mut ok = false;
        loop {
            thread::sleep(POLL_INTERVAL);
            // El marker llega antes de que uvicorn levante; sin puerto aún
            // no hay nada que sondear.
            if let Some(port) = *state.port.lock().unwrap() {
                if health_ok(port) {
                    ok = true;
                    break;
                }
            }
            // El proceso murió antes de servir: no seguir esperando.
            let dead = state
                .child
                .lock()
                .unwrap()
                .as_mut()
                .and_then(|c| c.try_wait().ok().flatten())
                .is_some();
            if dead {
                last_error = "el sidecar se cerró antes de responder /api/health".into();
                break;
            }
            if Instant::now() > deadline {
                last_error = "timeout: el backend no reportó su puerto o /api/health no respondió en 120 s".into();
                break;
            }
        }

        if ok {
            // health_ok solo pasa con un puerto conocido: el marker llegó.
            let port = state
                .port
                .lock()
                .unwrap()
                .expect("puerto reportado por el marker antes de 'running'");
            state.healthy.store(true, Ordering::SeqCst);
            let url = format!("http://127.0.0.1:{port}");
            emit_state(app, "running", attempt, Some(&url), None);
            // Heartbeat: el evento "running" es one-shot; una webview que
            // carga la página después del primer emit no lo recibe jamás y
            // el redirect del bootstrap no ocurre. Se reemite cada 5 s
            // mientras el sidecar siga sano (kill_sidecar baja el flag).
            {
                let app_hb = app.clone();
                let attempt_hb = attempt;
                let url_hb = url.clone();
                thread::spawn(move || {
                    while let Some(st) = app_hb.try_state::<SidecarState>() {
                        if !st.healthy.load(Ordering::SeqCst) {
                            break;
                        }
                        thread::sleep(Duration::from_secs(5));
                        if st.healthy.load(Ordering::SeqCst) {
                            emit_state(&app_hb, "running", attempt_hb, Some(&url_hb), None);
                        }
                    }
                });
            }
            return Ok(());
        }

        kill_sidecar(state);
        if attempt == MAX_ATTEMPTS {
            let msg = format!(
                "el backend no arrancó después de {MAX_ATTEMPTS} intentos. {last_error}"
            );
            emit_state(app, "error", attempt, None, Some(msg.clone()));
            return Err(msg);
        }
        thread::sleep(RETRY_DELAY);
    }
    Err(last_error)
}

/// Puerto real del backend (para el redirect del frontend y el overlay).
#[tauri::command]
fn get_backend_port(state: State<'_, SidecarState>) -> Result<u16, String> {
    match *state.port.lock().unwrap() {
        Some(port) => Ok(port),
        None => Err("el backend todavía no reportó su puerto".to_string()),
    }
}

/// T5.2: la shell arrancó con el flag `--provision` (post-install: abre
/// directo a la pantalla de provisión).
#[tauri::command]
fn provision_requested() -> bool {
    std::env::args().any(|arg| arg == "--provision")
}

/// I18N-SPLASH: el splash de arranque vive en el origen del bundle
/// (tauri.localhost), donde el localStorage está aislado del origen de la app
/// y no puede leer el idioma que eligió el usuario. `set_ui_lang` lo espeja a
/// un archivo en app_data (lo llama i18n.js al cambiar el idioma) y
/// `ui_lang` se lo devuelve al splash por IPC. Sin valor espejado todavía:
/// None → el frontend usa el mismo default inicial que i18n.js ("es").
const UI_LANGS: [&str; 2] = ["es", "en"];

fn ui_lang_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("ui_lang"))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn ui_lang(app: AppHandle) -> Option<String> {
    let raw = std::fs::read_to_string(ui_lang_path(&app).ok()?).ok()?;
    let raw = raw.trim().to_lowercase();
    UI_LANGS.contains(&raw.as_str()).then(|| raw)
}

#[tauri::command]
fn set_ui_lang(app: AppHandle, lang: String) -> Result<(), String> {
    let lang = lang.trim().to_lowercase();
    if !UI_LANGS.contains(&lang.as_str()) {
        return Err(format!("idioma de UI no soportado: {lang}"));
    }
    let path = ui_lang_path(&app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, &lang).map_err(|e| e.to_string())
}

/// Gate del redirect del bootstrap: solo pasa con /api/health verificado
/// por la shell (ver SidecarState::healthy).
#[tauri::command]
fn sidecar_healthy(state: State<'_, SidecarState>) -> bool {
    state.healthy.load(Ordering::SeqCst)
}

#[tauri::command]
fn sidecar_restart(app: AppHandle) -> Result<(), String> {
    let state = app.state::<SidecarState>();
    kill_sidecar(&state);
    // Si el ciclo anterior ya terminó (error final) el flag está libre y se
    // arranca uno nuevo; si sigue vivo, él mismo detecta la muerte del child
    // y reintenta por su cuenta.
    if !state.active.load(Ordering::SeqCst) {
        start_sidecar(app);
    }
    Ok(())
}

/// T6.1: detiene el sidecar (backend) ANTES del auto-update. Con
/// glyvex-backend.exe vivo, los .dll/.pyd de `_internal/` quedan con lock y
/// el instalador NSIS falla en "Error abriendo archivo para escritura". En
/// estado "running" el ciclo de vida ya terminó (active=false), así que
/// kill_sidecar NO dispara re-spawn (solo se rompe el heartbeat).
#[tauri::command]
fn stop_sidecar(app: AppHandle) {
    let state = app.state::<SidecarState>();
    // El auto-update mata la app y después mata al proceso: el fan debe
    // volver a lo suyo antes de que el instalador tome el lock.
    restore_fans_before_exit(&state);
    kill_sidecar(&state);
}

/// Muestra, des-minimiza y enfoca la ventana principal (label "main").
fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(SidecarState::default());
            start_sidecar(app.handle().clone());

            // T5.4: icono en bandeja + menu (Abrir / Minimizar / Salir).
            let handle = app.handle();
            let open_item =
                MenuItem::with_id(handle, "tray-open", "Abrir GlyvexAI Suite", true, None::<&str>)?;
            let minimize_item = MenuItem::with_id(
                handle,
                "tray-minimize",
                "Minimizar a bandeja",
                true,
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(handle, "tray-quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(handle, &[&open_item, &minimize_item, &quit_item])?;

            let _tray = TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().cloned().unwrap())
                .menu(&menu)
                .tooltip("GlyvexAI Suite")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray-open" => focus_main_window(app),
                    "tray-minimize" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.hide();
                        }
                    }
                    "tray-quit" => {
                        if let Some(state) = app.try_state::<SidecarState>() {
                            restore_fans_before_exit(&state);
                            kill_sidecar(&state);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        focus_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        // Cerrar (X) no termina: minimiza a la bandeja. La salida real es
        // "Salir" del menu de la bandeja (app.exit) o el auto-update.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_backend_port,
            sidecar_restart,
            stop_sidecar,
            provision_requested,
            sidecar_healthy,
            ui_lang,
            set_ui_lang
        ])
        .build(tauri::generate_context!())
        .expect("error al construir la app Tauri");
    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<SidecarState>() {
                restore_fans_before_exit(&state);
                kill_sidecar(&state);
            }
        }
    });
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// SEC2-22: cerrar el handle del Job (lo que hace la OS cuando el proceso
    /// de la shell muere sin correr su shutdown: crash, Task Manager) debe
    /// terminar al proceso asignado. Se simula con un cmd largo y un drop
    /// explicito del JobHandle; el nieto llama-server hereda el job por ser
    /// creado desde un proceso ya dentro de el.
    #[test]
    fn job_object_kills_assigned_process_when_job_handle_closes() {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut child = Command::new("cmd")
            .args(["/C", "ping -n 30 127.0.0.1 >nul"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .expect("dummy sidecar");
        let job = attach_kill_on_job(&child).expect("job object");
        assert!(
            child.try_wait().unwrap().is_none(),
            "el proceso asignado debe seguir vivo mientras el job existe"
        );
        drop(job);
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if child.try_wait().unwrap().is_some() {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "el job no termino al proceso asignado al cerrarse su handle"
            );
            thread::sleep(Duration::from_millis(100));
        }
    }
}
