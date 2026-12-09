import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createBrowserRouter, RouterProvider, NavLink, Outlet, useLocation, useNavigate, useRouteError } from "react-router-dom";
import {
  MessageSquare, Rocket, Gauge, Activity, FileBarChart, Settings,
  CheckCircle2, Circle, Palette, Cpu, Download, Loader2, AlertTriangle, ExternalLink as ExternalLinkIcon,
} from "lucide-react";
import { ToastProvider } from "./components/ToastNotification.jsx";
import { isTauri } from "./lib/tauri.js";
import ExternalLink from "./components/ExternalLink.jsx";
import { getStoredTheme, applyTheme, nextInList, isExternalThemeName, syncThemeLinks, findRememberedTheme, hasStoredThemePreference, THEMES, THEME_META, THEME_CHANGED_EVENT, THEME_LIST_CHANGED_EVENT } from "./lib/theme.js";
import { DEFAULT_BRAND_NAME, getCachedBrand, loadBrand, setAppWindowTitle, BRAND_CHANGED_EVENT } from "./lib/brand.js";
import MatrixRain from "./components/MatrixRain.jsx";
import { consumeSSE } from "./lib/sse.js";
import { runtimeSizeMb, accelOffered, accelFlavorLabel } from "./lib/runtimeSize.js";
import StatusWidget from "./components/StatusWidget.jsx";
import LanguageSelector from "./components/LanguageSelector.jsx";
import SidecarOverlay from "./components/SidecarOverlay.jsx";
import AboutModal from "./components/AboutModal.jsx";
import GlyvexAiIcon from "./components/GlyvexAiIcon.jsx";
// Las páginas son chunk propios (React.lazy): el bundle inicial deja de cargar
// recharts/markdown/highlight.js hasta que se visita cada módulo.
const Chat = lazy(() => import("./pages/Chat.jsx"));
const Launcher = lazy(() => import("./pages/Launcher.jsx"));
const Benchmark = lazy(() => import("./pages/Benchmark.jsx"));
const Monitor = lazy(() => import("./pages/Monitor.jsx"));
const Reports = lazy(() => import("./pages/Reports.jsx"));
const Config = lazy(() => import("./pages/Config.jsx"));
const ThemeStudio = lazy(() => import("./pages/ThemeStudio.jsx"));
const Provision = lazy(() => import("./pages/Provision.jsx"));

const NAV_ITEMS = [
  { to: "/", labelKey: "nav.chat", icon: MessageSquare, end: true },
  { to: "/launcher", labelKey: "nav.launcher", icon: Rocket },
  { to: "/benchmark", labelKey: "nav.benchmark", icon: Gauge },
  { to: "/monitor", labelKey: "nav.monitor", icon: Activity },
  { to: "/reports", labelKey: "nav.reports", icon: FileBarChart },
  { to: "/themes", labelKey: "nav.themes", icon: Palette },
  { to: "/config", labelKey: "nav.config", icon: Settings },
];

/**
 * El fondo del nav-link activo necesita algo más de opacidad en light para
 * mantener contraste legible sobre --color-glyvex-accent (teal más oscuro
 * en ese tema): 10% en light, 15% en dark.
 */
function makeNavLinkClasses(theme) {
  return function navLinkClasses({ isActive }) {
    return [
      "flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors",
      isActive
        ? "gx-nav-on " + (theme === "light"
          ? "bg-glyvex-accent/10 text-glyvex-accent"
          : "bg-glyvex-accent/15 text-glyvex-accent")
        : "text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card",
    ].join(" ");
  };
}

function allBackendPathsEmpty(cfg) {
  const backends = cfg?.backends || {};
  return Object.values(backends).every((b) => !b.binary_path && !b.python_env);
}

/** Misma silueta que GlyvexAiIcon (components/GlyvexAiIcon.jsx) pero en currentColor plano, para la marca de agua. */
function GlyvexAiWatermark({ size = 400 }) {
  return (
    <svg viewBox="0 0 80 80" width={size} height={size} xmlns="http://www.w3.org/2000/svg">
      <circle cx="40" cy="40" r="28" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="40" cy="40" r="8" fill="currentColor" />
      <circle cx="40" cy="12" r="4.5" fill="currentColor" />
      <circle cx="64" cy="26" r="4.5" fill="currentColor" />
      <circle cx="64" cy="54" r="4.5" fill="currentColor" opacity="0.75" />
      <circle cx="40" cy="68" r="4.5" fill="currentColor" opacity="0.75" />
      <circle cx="16" cy="54" r="4.5" fill="currentColor" />
      <circle cx="16" cy="26" r="4.5" fill="currentColor" opacity="0.55" />
      <line x1="40" y1="32" x2="40" y2="16" stroke="currentColor" strokeWidth="1.5" />
      <line x1="47" y1="35" x2="60" y2="29" stroke="currentColor" strokeWidth="1.5" />
      <line x1="47" y1="45" x2="60" y2="51" stroke="currentColor" strokeWidth="1.5" />
      <line x1="40" y1="48" x2="40" y2="64" stroke="currentColor" strokeWidth="1.5" />
      <line x1="33" y1="45" x2="20" y2="51" stroke="currentColor" strokeWidth="1.5" />
      <line x1="33" y1="35" x2="20" y2="29" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function OnboardingScreen({ onDismiss, brandName = DEFAULT_BRAND_NAME }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [cfg, setCfg] = useState(null);
  const [modelsCount, setModelsCount] = useState(0);
  const [hasActiveProcess, setHasActiveProcess] = useState(false);
  const [runtime, setRuntime] = useState(null);
  const [dl, setDl] = useState(null);
  const abortRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    function poll() {
      Promise.all([
        fetch("/api/config").then((r) => r.json()),
        fetch("/api/models").then((r) => r.json()).catch(() => []),
        fetch("/api/launcher/status").then((r) => r.json()).catch(() => []),
        fetch("/api/runtime/status").then((r) => r.json()).catch(() => null),
      ])
        .then(([config, models, procs, rt]) => {
          if (cancelled) return;
          setCfg(config);
          setModelsCount(Array.isArray(models) ? models.length : 0);
          setHasActiveProcess(Array.isArray(procs) && procs.some((p) => p.state === "running"));
          setRuntime(rt);
        })
        .catch(() => {});
    }
    poll();
    const intervalId = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
      abortRef.current?.abort();
    };
  }, []);

  async function handleRuntimeDownload() {
    const controller = new AbortController();
    abortRef.current = controller;
    setDl({ phase: "downloading", pct: 0, detail: "" });
    try {
      const res = await fetch("/api/runtime/download", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || t("onboarding.runtimeError"));
      }
      await consumeSSE(res, controller.signal, (event) => {
        if (event.type === "progress") {
          setDl({ phase: "downloading", pct: event.pct, detail: event.detail });
        } else if (event.type === "done") {
          setDl(null);
          setRuntime(event.status);
        } else if (event.type === "error") {
          setDl({ phase: "error", error: event.message });
        }
      });
    } catch (err) {
      setDl({ phase: "error", error: err.message });
    }
  }

  if (!cfg) return null;

  const step1Done = !allBackendPathsEmpty(cfg);
  const step2Done = (cfg.model_dirs || []).length > 0 && modelsCount > 0;
  const step3Done = hasActiveProcess;

  // Estado del paso "Descargar runtime" (RT-10): experto gana (usa su
  // binario), luego descarga en curso, error, ready. En plataformas
  // soportadas (Windows x64 / Linux x64) el motor base se ofrece a TODA la
  // GPU (la aceleración depende de la familia); el backend decide "no
  // soportado" vía state, y el frontend solo lo renderiza.
  const expertBinary = cfg?.backends?.llama_server?.binary_path;
  const gpuLabel = runtime?.gpu === "cpu" ? "CPU" : (runtime?.gpu || "CPU");
  // RT-10 B1: la oferta de aceleración y la estimación de tamaño dependen de
  // la familia (espejo de ACCEL_SOURCES del backend en lib/runtimeSize.js).
  const offerAccel = accelOffered(runtime?.gpu_family);
  const sizeMb = runtimeSizeMb(runtime?.gpu_family, runtime?.accel_choice);
  // RT-16: etiqueta del flavor instalado (p. ej. "CUDA 13.5") para el paso 3;
  // null (CPU/legado/experto) → texto original sin sufijo.
  const flavorLabel = accelFlavorLabel(runtime?.accel_flavor);

  let runtimeView;
  if (expertBinary) runtimeView = "expert";
  else if (dl?.phase === "downloading" || runtime?.state === "downloading") runtimeView = "downloading";
  else if (dl?.phase === "error" || runtime?.state === "error") runtimeView = "error";
  else if (runtime?.state === "ready") runtimeView = "ready";
  else if (runtime?.state === "unsupported") runtimeView = "skipped";
  else runtimeView = "action";

  const steps = [
    { n: 1, label: t("onboarding.step1"), done: step1Done, to: "/config" },
    { n: 2, label: t("onboarding.step2"), done: step2Done, to: "/config" },
    { n: 3, label: t("onboarding.step3"), done: step3Done, to: "/launcher" },
  ];

  function goTo(to) { navigate(to); onDismiss(); }

  return (
    <div className="fixed inset-0 z-40 bg-glyvex-bg/95 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-glyvex-card border border-glyvex-border rounded-lg p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold">{t("onboarding.title", { brand: brandName })}</h2>
          <p className="text-sm text-glyvex-muted mt-1">
            {t("onboarding.subtitle")}
          </p>
        </div>
        <div className="rounded-md border border-glyvex-border p-4 space-y-3">
          {runtimeView === "ready" && (
            <>
              <div className="flex items-center gap-2 text-sm font-medium">
                <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                {flavorLabel
                  ? t("onboarding.runtimeReadyFlavor", { pin: runtime?.pin, flavor: flavorLabel })
                  : t("onboarding.runtimeReady", { pin: runtime?.pin })}
              </div>
              <p className="text-xs text-glyvex-muted">
                {t("onboarding.runtimeReadySub", { gpu: gpuLabel })}
              </p>
              {offerAccel && !runtime?.accel && (
                <p className="text-xs text-amber-400">
                  {t("onboarding.runtimeDegraded")}
                </p>
              )}
              {runtime?.cuda_note && (
                <p className="text-xs text-amber-400">
                  {t("onboarding.runtimeCudaNote", { cc: runtime.cuda_note })}
                </p>
              )}
            </>
          )}
          {runtimeView === "expert" && (
            <>
              <div className="flex items-center gap-2 text-sm font-medium">
                <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                {t("onboarding.runtimeExpert")}
              </div>
              <p className="text-xs text-glyvex-muted">{t("onboarding.runtimeExpertSub")}</p>
            </>
          )}
          {runtimeView === "downloading" && (
            <>
              <div className="flex items-center gap-2 text-sm font-medium">
                <Loader2 size={18} className="text-glyvex-accent animate-spin shrink-0" />
                {t("onboarding.runtimeDownloading")}
              </div>
              <div className="h-2 rounded-full bg-glyvex-border overflow-hidden">
                <div className="h-full bg-glyvex-accent transition-all" style={{ width: `${dl?.pct ?? 0}%` }} />
              </div>
              {dl?.detail && (
                <p className="text-xs text-glyvex-muted">{Math.round(dl.pct)}% · {dl.detail}</p>
              )}
            </>
          )}
          {runtimeView === "action" && (
            <>
              <div className="flex items-center gap-2 text-sm font-medium">
                <Cpu size={18} className="text-glyvex-accent shrink-0" />
                {t("onboarding.runtimeGpuDetected", { gpu: gpuLabel })}
              </div>
              <p className="text-xs text-glyvex-muted">
                {t("onboarding.runtimeSize", { size: sizeMb })}
                {!offerAccel && <> · {t("onboarding.runtimeCpuNote")}</>}
              </p>
              <button type="button" onClick={handleRuntimeDownload}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500">
                <Download size={16} />{t("onboarding.runtimeDownload")}
              </button>
            </>
          )}
          {runtimeView === "error" && (
            <>
              <div className="flex items-center gap-2 text-sm font-medium text-red-400">
                <AlertTriangle size={18} className="shrink-0" />
                {t("onboarding.runtimeError")}
              </div>
              <p className="text-xs text-red-400/80 break-all">{dl?.error || runtime?.error}</p>
              <button type="button" onClick={handleRuntimeDownload}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium border border-glyvex-accent/40 bg-glyvex-accent/15 text-glyvex-accent hover:bg-glyvex-accent/25">
                {t("onboarding.runtimeRetry")}
              </button>
            </>
          )}
          {runtimeView === "skipped" && (
            <div className="flex items-start gap-2">
              <AlertTriangle size={18} className="text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm text-glyvex-text">
                  {t("onboarding.runtimeUnsupported")}
                </p>
                <button type="button" onClick={() => goTo("/config")}
                  className="text-xs text-glyvex-accent hover:underline">
                  {t("onboarding.runtimeGoConfig")}
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="space-y-2">
          {steps.map((step) => (
            <button key={step.n} type="button" onClick={() => goTo(step.to)}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md border border-glyvex-border hover:bg-glyvex-card-hi text-left">
              {step.done
                ? <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                : <Circle size={18} className="text-glyvex-muted shrink-0" />}
              <span className={step.done ? "text-glyvex-muted line-through" : "text-glyvex-text"}>
                {step.n}. {step.label}
              </span>
            </button>
          ))}
        </div>
        <button type="button" onClick={onDismiss}
          className="w-full text-center text-sm text-glyvex-muted hover:text-glyvex-text">
          {t("onboarding.skip")}
        </button>
      </div>
    </div>
  );
}

// Páginas que son un espacio de trabajo y aprovechan todo el ancho de la
// pantalla. En 6xl (1152 px) el chat quedaba en ~800 px al restarle el panel
// de configuración, y las respuestas con código o tablas se veían angostas.
const WIDE_ROUTES = new Set(["/"]);

function PageLoading() {
  return (
    <div className="flex items-center justify-center py-24">
      <Loader2 size={22} className="animate-spin text-glyvex-muted" />
    </div>
  );
}

// Chunk stale: un auto-update (o reinstalación) cambia los assets en disco
// mientras la webview sigue con el documento viejo; Vite re-hace el hash de
// los nombres de chunk en cada build, así que el import dinámico de una
// página falla con "Failed to fetch dynamically imported module". Un reload
// completo carga el index.html nuevo con los hashes vigentes. Guardia de
// 30 s: si vuelve a fallar de inmediato, los assets están realmente rotos —
// se detiene el loop y se ofrece recarga manual.
const CHUNK_RELOAD_GUARD_MS = 30000;
const CHUNK_RELOAD_KEY = "gx-stale-chunk-reload";

function isStaleChunkError(error) {
  return /dynamically imported module|loading chunk|unable to preload/i.test(
    String(error?.message || error || ""),
  );
}

function ChunkReloadError() {
  const { t } = useTranslation();
  // errorElement no pasa props en React Router: el error real solo se obtiene
  // con useRouteError(). Con el viejo ({ error }) siempre llegaba undefined, la
  // detección stale-chunk nunca se activaba y todo error se mostraba como
  // "Actualizando la aplicación…".
  const routeError = useRouteError();
  // SEC2-18: el Error se construye UNA vez por error de ruta (useMemo). Al
  // recrearlo en cada render, useEffect([error]) volvía a ejecutarse: un
  // re-render dentro de los 1500 ms cancelaba el timer (cleanup) y la corrida
  // siguiente caía en el guard de 30 s → manual=true, o sea el auto-reload por
  // stale-chunk quedaba desactivado en silencio.
  const message = String(routeError?.message ?? routeError?.data ?? routeError ?? "");
  const error = useMemo(() => new Error(message), [message]);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    if (!isStaleChunkError(error)) return;
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    } catch {
      /* sin sessionStorage: se intenta el reload de todos modos */
    }
    if (Date.now() - last < CHUNK_RELOAD_GUARD_MS) {
      setManual(true);
      return;
    }
    try {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    } catch {
      /* guard no disponible: el reload sigue siendo idempotente */
    }
    const timer = setTimeout(() => window.location.reload(), 1500);
    return () => clearTimeout(timer);
  }, [error]);
  // Error ajeno a chunks (p. ej. un TypeError dentro de una página lazy): no lo
  // disfrazar de "Actualizando la aplicación" — mostrar el error real. Sin esto,
  // un bug de código queda escondido detrás del spinner de "updating" y el QA lo
  // reporta como problema de versiones (pasó con los perms undefined de rodaja-b).
  if (!isStaleChunkError(error)) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="max-w-md w-full bg-glyvex-card border border-glyvex-border rounded-lg p-6 text-center space-y-3">
          <AlertTriangle size={28} className="mx-auto text-red-400" />
          <h2 className="text-lg font-semibold">{t("chunkError.pageError")}</h2>
          <p className="text-xs font-mono text-glyvex-muted break-all">
            {String(error?.message || error || "")}
          </p>
          <p className="text-sm text-glyvex-muted">{t("chunkError.pageErrorHint")}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium border border-glyvex-accent/40 bg-glyvex-accent/15 text-glyvex-accent hover:bg-glyvex-accent/25"
          >
            {t("chunkError.reload")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-center py-24">
      <div className="max-w-md w-full bg-glyvex-card border border-glyvex-border rounded-lg p-6 text-center space-y-3">
        {manual ? (
          <>
            <AlertTriangle size={28} className="mx-auto text-amber-400" />
            <h2 className="text-lg font-semibold">{t("chunkError.manual")}</h2>
            <p className="text-sm text-glyvex-muted">{t("chunkError.manualHint")}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium border border-glyvex-accent/40 bg-glyvex-accent/15 text-glyvex-accent hover:bg-glyvex-accent/25"
            >
              {t("chunkError.reload")}
            </button>
          </>
        ) : (
          <>
            <Loader2 size={28} className="mx-auto animate-spin text-glyvex-accent" />
            <h2 className="text-lg font-semibold">{t("chunkError.title")}</h2>
            <p className="text-sm text-glyvex-muted">{t("chunkError.hint")}</p>
          </>
        )}
      </div>
    </div>
  );
}

// Guard de obsolesencia al arrancar: si el backend está sirviendo una
// construcción distinta a la que corre en memoria, la webview muestra un
// bundle cacheado de la instalación anterior (caché de WebView2 sobre el
// origen fijo del backend). Se compara el sello /gx-version.json del dist en
// disco con la versión embebida en esta construcción (vite define); si
// difieren, se recarga UNA vez. Comparte el guard de 30 s de ChunkReloadError
// para que dos detecciones no encadenen un loop de reloads. En dev no existe
// el endpoint: el guard queda dormido.
function useStaleBundleGuard() {
  useEffect(() => {
    if (typeof fetch !== "function" || typeof __GX_APP_VERSION__ !== "string") return;
    let cancelled = false;
    fetch("/gx-version.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d || typeof d.version !== "string") return;
        if (d.version === __GX_APP_VERSION__) return; // construcción vigente: nada que hacer
        let last = 0;
        try {
          last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        } catch {
          /* sin sessionStorage: se intenta el reload de todos modos */
        }
        if (Date.now() - last < CHUNK_RELOAD_GUARD_MS) return;
        try {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
        } catch {
          /* guard no disponible: el reload sigue siendo idempotente */
        }
        window.location.reload();
      })
      .catch(() => {}); // sin sello (dev, backend viejo): guard inactivo
    return () => {
      cancelled = true;
    };
  }, []);
}

function Layout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  // style/responsive: el techo anterior (max-w-6xl = 1152px) dejaba espacio
  // muerto en monitores >= 1440px; subido a 1600px (rutas amplias: 2100px).
  const mainWidth = WIDE_ROUTES.has(pathname) ? "max-w-[2100px]" : "max-w-[1600px]";
  const [shouldShowOnboarding, setShouldShowOnboarding] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [theme, setTheme] = useState(getStoredTheme());
  // Temas externos detectados (carpetas con .css en data/themes/): el
  // listado define el ciclo, los swatches y el <link> del tema activo.
  const [externalThemes, setExternalThemes] = useState([]);
  const [themesLoaded, setThemesLoaded] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  // BR-1: marca white-label del licenciado. Estado inicial = cache de la última
  // corrida (así el primer pintado ya sale con la marca, sin flash default);
  // el fetch refresca o limpia cuando el backend responde.
  const [brand, setBrand] = useState(getCachedBrand());
  const brandName = brand?.name || DEFAULT_BRAND_NAME;

  useStaleBundleGuard();

  useEffect(() => {
    let cancelled = false;
    loadBrand().then((b) => {
      if (!cancelled) setBrand(b);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Config → Marca guardó o borró la marca: recargar sin reiniciar (espejo
  // del listener de THEME_CHANGED_EVENT).
  useEffect(() => {
    const reload = () => {
      loadBrand().then(setBrand);
    };
    window.addEventListener(BRAND_CHANGED_EVENT, reload);
    return () => {
      window.removeEventListener(BRAND_CHANGED_EVENT, reload);
    };
  }, []);

  // Título de ventana SOLO si hay marca: sin marca manda el título del build.
  // hadBrandRef distingue "nunca hubo marca" (no tocar el título) de "la
  // acabamos de quitar" (restaurar el default).
  const hadBrandRef = useRef(false);
  useEffect(() => {
    if (brand?.name) {
      hadBrandRef.current = true;
      setAppWindowTitle(brand.name);
    } else if (hadBrandRef.current) {
      hadBrandRef.current = false;
      setAppWindowTitle(DEFAULT_BRAND_NAME);
    }
  }, [brand]);

  // El tema de la marca aplica solo si no hay preferencia guardada: quien elige
  // un tema manda (regla de prefs de Config). applyTheme valida el nombre y si
  // la carpeta externa no existe, el guard de themes de arriba ya cae a dark.
  useEffect(() => {
    if (brand?.theme && !hasStoredThemePreference()) {
      applyTheme(brand.theme);
    }
  }, [brand]);

  useEffect(() => {
    const onThemeChanged = (e) => setTheme(e.detail);
    window.addEventListener(THEME_CHANGED_EVENT, onThemeChanged);
    return () => window.removeEventListener(THEME_CHANGED_EVENT, onThemeChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadThemes = () =>
      fetch("/api/themes")
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled) setExternalThemes(d.themes ?? []);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setThemesLoaded(true);
        });
    loadThemes();
    // Un tema recién guardado en el Estudio (TH-3) no está en este listado
    // hasta el refresco: el estudio publica este evento y acá volvemos a
    // leer, para que entre al ciclo, al selector y al <link> como cualquiera.
    window.addEventListener(THEME_LIST_CHANGED_EVENT, loadThemes);
    return () => {
      cancelled = true;
      window.removeEventListener(THEME_LIST_CHANGED_EVENT, loadThemes);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    THEMES.forEach((t) => root.classList.remove(t));
    if (THEMES.includes(theme)) {
      root.classList.add(theme);
      syncThemeLinks(null);
    } else if (isExternalThemeName(theme)) {
      // Con el listado aún en vuelo la meta es null: al llegar, el efecto
      // vuelve a correr (depende de externalThemes) y inyecta los <link>.
      // findRememberedTheme cubre la ventana entre el POST del estudio y el
      // refresco del listado (el tema recién creado se aplica al instante).
      const meta =
        externalThemes.find((x) => x.name === theme) ?? findRememberedTheme(theme);
      syncThemeLinks(meta);
    }
  }, [theme, externalThemes]);

  // Tema externo persistido cuya carpeta ya no existe: volver a dark.
  // Un tema recién creado (en rememberedThemes) no cuenta como ausente.
  useEffect(() => {
    if (
      themesLoaded &&
      isExternalThemeName(theme) &&
      !externalThemes.some((x) => x.name === theme) &&
      !findRememberedTheme(theme)
    ) {
      applyTheme("dark");
    }
  }, [themesLoaded, externalThemes, theme]);

  const navLinkClasses = useMemo(() => makeNavLinkClasses(theme), [theme]);

  // Ciclo del header: internos primero, luego los externos detectados.
  const cycleList = useMemo(
    () => [...THEMES, ...externalThemes.map((x) => x.name)],
    [externalThemes]
  );
  const themeLabel = (name) =>
    THEMES.includes(name) ? t(THEME_META[name].labelKey) : name;
  const themeSwatch = (name) =>
    THEMES.includes(name)
      ? THEME_META[name].swatch
      : (externalThemes.find((x) => x.name === name)?.swatch ?? "#64748b");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/config").then((r) => r.json()).then((cfg) => {
      if (cancelled) return;
      const empty = (cfg.model_dirs || []).length === 0 && allBackendPathsEmpty(cfg);
      setShouldShowOnboarding(empty);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="gx-app min-h-screen flex flex-col bg-glyvex-bg text-glyvex-bg-text">
      {theme === "matrix" && <MatrixRain />}
      <header className="gx-shell border-b border-glyvex-border bg-glyvex-bg/95 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-[1600px] mx-auto flex items-center gap-6 px-4 py-3">
          <ExternalLink
            href="https://ai.glyvexgroup.com"
            className="flex items-center gap-2.5 hover:opacity-90 transition-opacity"
            title="Glyvex AI — glyvexgroup.com"
          >
            <GlyvexAiIcon size={28} />
            <span className="font-bold text-base tracking-tight">
              <span style={{ color: "#0d9488" }}>GLYVEX</span>
              <span style={{ color: "#7c3aed" }}> AI</span>
            </span>
          </ExternalLink>
          <nav className="flex items-center gap-1">
            {NAV_ITEMS.map(({ to, labelKey, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={navLinkClasses}>
                <Icon size={16} />
                {t(labelKey)}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <StatusWidget />
            <LanguageSelector />
            <button
              type="button"
              onClick={() => applyTheme(nextInList(cycleList, theme))}
              title={t("common.themeCycle", {
                current: themeLabel(theme),
                next: themeLabel(nextInList(cycleList, theme)),
              })}
              aria-label={t("common.themeCycle", {
                current: themeLabel(theme),
                next: themeLabel(nextInList(cycleList, theme)),
              })}
              className="relative p-1.5 rounded-md text-glyvex-bg-muted hover:text-glyvex-text hover:bg-glyvex-card transition-colors"
            >
              <Palette size={17} />
              {/* muestra del tema actual */}
              <span
                aria-hidden="true"
                className="absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full ring-1 ring-black/40"
                style={{ backgroundColor: themeSwatch(theme) }}
              />
            </button>
          </div>
        </div>
      </header>

      <div className="relative flex-1">
        {/* Marca de agua */}
        <div
          className="pointer-events-none fixed inset-0 flex items-center justify-center opacity-[0.02] z-0"
          aria-hidden="true"
        >
          <GlyvexAiWatermark size={400} />
        </div>
        <main className={`relative z-10 flex-1 ${mainWidth} w-full mx-auto px-4 py-6`}>
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      <footer className="gx-shell relative z-10 border-t border-glyvex-border bg-glyvex-bg-2 py-3 px-4">
        <div className="max-w-[1600px] mx-auto flex items-center justify-between text-xs text-glyvex-bg-muted">
          <span>
            {t("footer.developedBy")}{" "}
            <ExternalLink
              href="https://ai.glyvexgroup.com"
              className="text-glyvex-accent hover:text-glyvex-cyan transition-colors"
            >
              Glyvex AI
            </ExternalLink>
            {" · "}
            <ExternalLink
              href="https://glyvexgroup.com"
              className="hover:text-glyvex-bg-muted transition-colors"
            >
              Glyvex Group
            </ExternalLink>
            {" · "}
            <ExternalLink
              href="https://github.com/facebey/Glyvex-Group-AI-Suite-Open-Source"
              className="hover:text-glyvex-bg-muted transition-colors"
              title={t("footer.openSource")}
            >
              <span className="inline-flex items-center gap-1">
                <ExternalLinkIcon size={12} /> GitHub
              </span>
            </ExternalLink>
          </span>
          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            title={t("about.title", { brand: brandName })}
            className="hover:text-glyvex-text transition-colors"
          >
            {t("footer.rights", { year: new Date().getFullYear() })}
          </button>
        </div>
      </footer>

      <AutoProvisionGuard />
      {shouldShowOnboarding && !dismissed && (
        <OnboardingScreen onDismiss={() => setDismissed(true)} brandName={brandName} />
      )}
      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} brand={brand} />}
    </div>
  );
}

/**
 * Gap-1 (v0.6.3-beta): en el bundle empaquetado el runtime de llama.cpp no
 * viene instalado; si el usuario llega a cualquier pantalla sin él (el
 * instalador nunca pasó --provision), se lo redirige una vez a /provision
 * en vez de dejarlo en una app sin motor. En dev (sin sidecar) no hace nada.
 */
function AutoProvisionGuard() {
  const navigate = useNavigate();
  const location = useLocation();
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || !isTauri() || location.pathname === "/provision") return;
    fetch("/api/runtime/status")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        // checked=true solo con el fetch resuelto: un fallo transitorio
        // (backend arrancando) no cierra el guard para siempre y permite
        // reintentar en la próxima navegación.
        checked.current = true;
        if (data.state !== "ready") navigate("/provision", { replace: true });
      })
      .catch(() => {});
  }, [navigate, location.pathname]);
  return null;
}

// El errorElement va en cada ruta hija (no solo en la raíz): así el Layout —
// y con él el tema aplicado al document — sigue montado detrás de la
// pantalla de error.
const router = createBrowserRouter([
  { path: "/", element: <Layout />, errorElement: <ChunkReloadError />,
    children: [
      { index: true, element: <Chat />, errorElement: <ChunkReloadError /> },
      { path: "launcher", element: <Launcher />, errorElement: <ChunkReloadError /> },
      { path: "benchmark", element: <Benchmark />, errorElement: <ChunkReloadError /> },
      { path: "monitor", element: <Monitor />, errorElement: <ChunkReloadError /> },
      { path: "reports", element: <Reports />, errorElement: <ChunkReloadError /> },
      { path: "config", element: <Config />, errorElement: <ChunkReloadError /> },
      { path: "themes", element: <ThemeStudio />, errorElement: <ChunkReloadError /> },
      { path: "provision", element: <Provision />, errorElement: <ChunkReloadError /> },
    ],
  },
]);

export default function App() {
  return (
    <ToastProvider>
      {/* Solo activo dentro de la shell Tauri (sidecar de backend); inactivo en el browser */}
      <SidecarOverlay />
      <RouterProvider router={router} />
    </ToastProvider>
  );
}
