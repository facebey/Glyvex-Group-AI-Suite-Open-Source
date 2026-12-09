import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FolderOpen, Image, Palette, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import Section from "../components/ui/Section.jsx";
import Field from "../components/ui/Field.jsx";
import {
  EDITABLE_GROUPS,
  MAX_TEXTURE_BYTES,
  buildRecipe,
  buildStudioExport,
  buildThemeCss,
  canSave,
  evaluateContrasts,
  generatePalette,
  normalizeHex,
  parseStudioExport,
  sanitizeTextureFileName,
  validateRecipe,
} from "../lib/themeStudio.js";
import {
  EXTERNAL_THEME_NAME_RE,
  THEMES,
  applyTheme,
  forgetTheme,
  getStoredTheme,
  rememberTheme,
  syncThemeLinks,
  THEME_LIST_CHANGED_EVENT,
} from "../lib/theme.js";
import { formInputClasses as inputClasses } from "../lib/styles.js";
// Presets de textura: las mismas imágenes que usan los temas built-in
// Carbon/Metallic. En dev/build la importación da una URL servista por el
// propio bundle (100% local); al guardar, sus bytes se copian a la carpeta
// del tema para que el tema exportado sea autosuficiente.
import brushedUrl from "../assets/themes/brushed.png";
import carbonBgUrl from "../assets/themes/carbon-bg2.jpg";
import metalPlatesUrl from "../assets/themes/metal-plates.jpg";
import weaveUrl from "../assets/themes/carbon-weave.png";

/* El preview del estudio se comporta como un tema externo activo: quita las
 * clases built-in y pone el CSS generado al final del head, así gana por
 * cascada sin tocar el documento del usuario. Nunca escribe en disco. */
const PREVIEW_STYLE_ID = "gx-studio-preview";

function setStudioPreview(css) {
  const root = document.documentElement;
  THEMES.forEach((name) => root.classList.remove(name));
  let el = document.getElementById(PREVIEW_STYLE_ID);
  if (!el) {
    el = document.createElement("style");
    el.id = PREVIEW_STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = css;
}

function clearStudioPreview() {
  document.getElementById(PREVIEW_STYLE_ID)?.remove();
}

const BUILTIN_NAMES = new Set(["dark", "light", "carbon", "metallic", "matrix"]);

const TEXTURE_PRESETS = [
  { id: "carbon-bg", labelKey: "presetCarbonBg", url: carbonBgUrl, file: "texture-carbon-bg.jpg" },
  { id: "metal-plates", labelKey: "presetMetalPlates", url: metalPlatesUrl, file: "texture-metal-plates.jpg" },
  { id: "brushed", labelKey: "presetBrushed", url: brushedUrl, file: "texture-brushed.png" },
  { id: "weave", labelKey: "presetWeave", url: weaveUrl, file: "texture-weave.png" },
];

const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export default function ThemeStudio() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [mode, setMode] = useState("dark");
  const [accent, setAccent] = useState("#0d9488");
  const [tint, setTint] = useState(30);
  const [name, setName] = useState("");

  // Etapa 2a: overrides de colores por encima de la paleta generada (acepta
  // texto crudo mientras se escribe; el generador lo ignora si no es hex).
  const [overrides, setOverrides] = useState({});
  // Textura: { file, previewUrl, base64?, source } | null + destino y escala.
  const [texture, setTexture] = useState(null);
  const [texApp, setTexApp] = useState(true);
  const [texCards, setTexCards] = useState(false);
  const [texScale, setTexScale] = useState("tile");
  const [textureError, setTextureError] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [savedName, setSavedName] = useState("");

  // Etapa 2c: galería local + import/export de recetas.
  const importInputRef = useRef(null);
  const [gallery, setGallery] = useState([]);
  const [importError, setImportError] = useState("");
  const [appliedName, setAppliedName] = useState("");
  // Etapa 2d: borrado con confirmación inline (dos clics, sin modal).
  const [confirmDelete, setConfirmDelete] = useState("");
  const [deletedName, setDeletedName] = useState("");

  const textureActive = Boolean(texture) && (texApp || texCards);
  const textureSpec = useMemo(
    () =>
      textureActive
        ? { source: texture.source, file: texture.file, previewUrl: texture.previewUrl, app: texApp, cards: texCards, scale: texScale }
        : null,
    [textureActive, texture, texApp, texCards, texScale],
  );

  const picks = useMemo(
    () => ({ mode, accent, tint, overrides, texture: textureSpec }),
    [mode, accent, tint, overrides, textureSpec],
  );
  const previewCss = useMemo(
    () => buildThemeCss(picks, name || "tema", { preview: true }),
    [picks, name],
  );
  const palette = useMemo(() => generatePalette(picks), [picks]);
  const evals = useMemo(() => evaluateContrasts(palette), [palette]);
  const coreOk = useMemo(() => canSave(evals), [evals]);
  // Etapa 2b: los pares informativos de estado/gráficas solo se muestran si
  // fallan o si el usuario tocó ese color; con la paleta built-in el panel
  // se ve exactamente como en Etapa 2a.
  const visibleEvals = useMemo(
    () => evals.filter((e) => e.core || e.always || !e.ok || overrides[e.fg] !== undefined),
    [evals, overrides],
  );

  const trimmedName = name.trim();
  const nameOk =
    EXTERNAL_THEME_NAME_RE.test(trimmedName) && !BUILTIN_NAMES.has(trimmedName.toLowerCase());

  // Preview en vivo: cada cambio (o nombre, por la cabecera) se aplica a la
  // app entera al instante, sin escribir nada en disco.
  useEffect(() => {
    setStudioPreview(previewCss);
  }, [previewCss]);

  // Salir sin guardar descarta el preview y devuelve el tema persistido.
  useEffect(() => {
    return () => {
      clearStudioPreview();
      applyTheme(getStoredTheme());
    };
  }, []);

  // Galería (Etapa 2c): los temas externos ya expone GET /api/themes con
  // swatch y mtime; el refresco es el mismo evento que usa Config.
  useEffect(() => {
    let cancelled = false;
    const loadGallery = () =>
      fetch("/api/themes")
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled) setGallery(d.themes ?? []);
        })
        .catch(() => {});
    loadGallery();
    window.addEventListener(THEME_LIST_CHANGED_EVENT, loadGallery);
    return () => {
      cancelled = true;
      window.removeEventListener(THEME_LIST_CHANGED_EVENT, loadGallery);
    };
  }, []);

  function showImportErrors(errors) {
    const uniq = [...new Set(errors)];
    setImportError(uniq.map((code) => t(`themeStudio.importErrors.${code}`)).join(" · "));
  }

  async function save(replace = false) {
    setSaving(true);
    setError("");
    try {
      const body = {
        name: trimmedName,
        css: buildThemeCss(picks, trimmedName),
        // Etapa 2c: la receta viaja junto al CSS; con ella el tema se puede
        // reabrir y exportar desde la galería.
        recipe: buildRecipe(picks),
      };
      if (textureActive) {
        // El asset viaja en base64 y el backend lo escribe en la carpeta del
        // tema; el CSS guardado lo referencia con url("./archivo") relativo.
        let base64 = texture.base64;
        if (!base64) {
          const res = await fetch(texture.url);
          if (!res.ok) throw new Error("asset");
          base64 = await blobToBase64(await res.blob());
        }
        body.assets = [{ name: texture.file, data: base64 }];
      }
      if (replace) body.overwrite = true;
      const res = await fetch("/api/themes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 409) {
        setConflict(true);
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.detail || t("themeStudio.error"));
        return;
      }
      // La ficha del POST es la misma del listado: la recordamos para que el
      // App inyecte el <link> sin esperar el refresco, y aplicamos el tema
      // como cualquier tema externo (TH-2 puro, sin mecanismos nuevos).
      const card = await res.json();
      rememberTheme(card);
      clearStudioPreview();
      syncThemeLinks(card);
      applyTheme(trimmedName);
      window.dispatchEvent(new Event(THEME_LIST_CHANGED_EVENT));
      setSavedName(trimmedName);
    } catch {
      setError(t("themeStudio.errorNetwork"));
    } finally {
      setSaving(false);
    }
  }

  /* --- Acciones de la galería (Etapa 2c) --- */

  const themeFileUrl = (name, file) =>
    `/api/themes/${encodeURIComponent(name)}/${encodeURIComponent(file)}`;

  function applyCard(card) {
    // La vía TH-2 de siempre: la ficha ya viene del GET, se aplica igual que
    // un tema recién creado.
    rememberTheme(card);
    syncThemeLinks(card);
    applyTheme(card.name);
    setAppliedName(card.name);
  }

  async function deleteCard(card) {
    setConfirmDelete("");
    try {
      const res = await fetch(`/api/themes/${encodeURIComponent(card.name)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setImportError(t("themeStudio.galleryDeleteFailed"));
        return;
      }
    } catch {
      setImportError(t("themeStudio.galleryDeleteFailed"));
      return;
    }
    // Borrado: salir del cache de sesión (si no, App seguiría creyendo que
    // existe), caer a dark ya si era el tema en uso, y avisar por la vía
    // común: galería, Config y App refrescan con el evento que ya existe.
    forgetTheme(card.name);
    if (appliedName === card.name) setAppliedName("");
    if (getStoredTheme() === card.name) applyTheme("dark");
    window.dispatchEvent(new Event(THEME_LIST_CHANGED_EVENT));
    setDeletedName(card.name);
  }

  function applyRecipeToWizard(recipe, themeName, uploadAsset) {
    setMode(recipe.mode);
    setAccent(recipe.accent);
    setTint(recipe.tint);
    setOverrides({ ...recipe.overrides });
    setConflict(false);
    setSavedName("");
    setTextureError("");
    setImportError("");
    const tex = recipe.texture;
    if (tex) {
      const preset = TEXTURE_PRESETS.find((p) => p.file === tex.file);
      if (tex.preset && preset) {
        setTexture({ source: "preset", file: preset.file, url: preset.url, previewUrl: preset.url });
      } else if (!tex.preset && uploadAsset) {
        const ext = tex.file.slice(tex.file.lastIndexOf(".") + 1).toLowerCase();
        const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }[ext] || "image/png";
        setTexture({
          source: "upload",
          file: tex.file,
          previewUrl: `data:${mime};base64,${uploadAsset.data}`,
          base64: uploadAsset.data,
        });
      } else {
        // Preset desconocido (export de una versión más vieja): se carga el
        // tema sin textura en vez de rechazarlo entero.
        setTexture(null);
      }
      setTexApp(tex.app);
      setTexCards(tex.cards);
      setTexScale(tex.scale);
    } else {
      setTexture(null);
    }
    setName(themeName);
  }

  async function fetchRecipe(card) {
    const res = await fetch(themeFileUrl(card.name, "theme.json"));
    if (!res.ok) {
      setImportError(t("themeStudio.galleryOpenFailed"));
      return null;
    }
    let raw;
    try {
      raw = JSON.parse(await res.text());
    } catch {
      setImportError(t("themeStudio.importErrors.json"));
      return null;
    }
    const parsed = validateRecipe(raw);
    if (!parsed.ok) {
      showImportErrors(parsed.errors);
      return null;
    }
    return parsed.recipe;
  }

  async function fetchUploadTexture(card, recipe) {
    const tex = recipe.texture;
    if (!tex || tex.preset) return null;
    try {
      const res = await fetch(themeFileUrl(card.name, tex.file));
      if (!res.ok) return null;
      return { name: tex.file, data: await blobToBase64(await res.blob()) };
    } catch {
      return null;
    }
  }

  async function openCard(card) {
    const recipe = await fetchRecipe(card);
    if (!recipe) return;
    const asset = await fetchUploadTexture(card, recipe);
    applyRecipeToWizard(recipe, card.name, asset);
  }

  async function exportCard(card) {
    const recipe = await fetchRecipe(card);
    if (!recipe) return;
    const asset = await fetchUploadTexture(card, recipe);
    const json = buildStudioExport(card.name, recipe, asset ? [asset] : []);
    // Descarga 100% local (blob), sin red.
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${card.name}.glyvextheme.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function importTheme(file) {
    try {
      const parsed = parseStudioExport(await file.text());
      if (!parsed.ok) {
        showImportErrors(parsed.errors);
        return;
      }
      const wanted = parsed.recipe.texture && !parsed.recipe.texture.preset ? parsed.recipe.texture.file : null;
      const asset = wanted ? parsed.assets.find((a) => a.name === wanted) || null : null;
      applyRecipeToWizard(parsed.recipe, parsed.name, asset);
    } catch {
      setImportError(t("themeStudio.importErrors.json"));
    }
  }

  function leaveToConfig() {
    // Sin guardar: el cleanup del preview restaura el tema del usuario.
    navigate("/config");
  }

  function pickPreset(preset) {
    if (!preset) {
      setTexture(null);
      setTextureError("");
      return;
    }
    setTexture({ source: "preset", file: preset.file, url: preset.url, previewUrl: preset.url });
    setTextureError("");
  }

  async function pickUpload(file) {
    setTextureError("");
    if (!file) return;
    if (!UPLOAD_TYPES.has(file.type)) {
      setTextureError(t("themeStudio.textureBadType"));
      return;
    }
    if (file.size > MAX_TEXTURE_BYTES) {
      setTextureError(t("themeStudio.textureTooLarge"));
      return;
    }
    const fileName = sanitizeTextureFileName(file.name, file.type);
    if (!fileName) {
      setTextureError(t("themeStudio.textureBadType"));
      return;
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    setTexture({
      source: "upload",
      file: fileName,
      previewUrl: dataUrl,
      base64: dataUrl.split(",")[1] || "",
    });
  }

  const swatches = ["bg", "card", "card-hi", "accent", "text", "muted", "ok", "warn", "crit"].map(
    (token) => ({ token, value: palette.tokens[token] }),
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Palette className="h-6 w-6 text-glyvex-accent" />
          <h1 className="text-xl font-semibold">{t("themeStudio.title")}</h1>
        </div>
        <button
          type="button"
          onClick={leaveToConfig}
          className="inline-flex items-center gap-2 text-sm text-glyvex-muted hover:text-glyvex-text"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("themeStudio.back")}
        </button>
      </div>

      <p className="text-sm text-glyvex-muted">{t("themeStudio.intro")}</p>

      {savedName && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-glyvex-accent/40 bg-glyvex-card p-3 text-sm">
          <CheckCircle2 className="h-4 w-4 text-glyvex-ok" />
          <span>{t("themeStudio.saved", { name: savedName })}</span>
          <span className="text-glyvex-muted">{t("themeStudio.savedHint")}</span>
        </div>
      )}

      <Section title={t("themeStudio.createSection")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("themeStudio.mode")}>
            <div className="flex gap-2">
              {["dark", "light"].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    // Cambiar de modo invierte todas las superficies: los
                    // colores personalizados del modo anterior no tienen
                    // sentido en el nuevo.
                    setMode(m);
                    setOverrides({});
                  }}
                  className={`rounded-md border px-3 py-1.5 text-sm ${
                    mode === m
                      ? "border-glyvex-accent bg-glyvex-veil text-glyvex-text"
                      : "border-glyvex-border text-glyvex-muted"
                  }`}
                >
                  {t(`themeStudio.mode${m === "dark" ? "Dark" : "Light"}`)}
                </button>
              ))}
            </div>
          </Field>

          <Field label={t("themeStudio.accent")}>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded-md border border-glyvex-border bg-transparent"
              />
              <input
                type="text"
                className={inputClasses}
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                spellCheck={false}
              />
            </div>
          </Field>

          <Field label={t("themeStudio.tint")}>
            <input
              type="range"
              min="0"
              max="100"
              value={tint}
              onChange={(e) => setTint(Number(e.target.value))}
              className="gx-range w-full"
            />
            <p className="mt-1 text-xs text-glyvex-muted-2">{t("themeStudio.tintHint")}</p>
          </Field>

          <Field label={t("themeStudio.name")}>
            <input
              type="text"
              className={inputClasses}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setConflict(false);
                setSavedName("");
              }}
              maxLength="64"
              placeholder={t("themeStudio.namePlaceholder")}
            />
            {name.trim() && !nameOk && (
              <p className="mt-1 text-xs text-glyvex-crit">{t("themeStudio.nameInvalid")}</p>
            )}
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {swatches.map(({ token, value }) => (
            <span
              key={token}
              title={token}
              className="h-6 w-10 rounded border border-glyvex-border"
              style={{ backgroundColor: value }}
            />
          ))}
        </div>
      </Section>

      <Section title={t("themeStudio.advancedTitle")}>
        <p className="mb-3 text-sm text-glyvex-muted">{t("themeStudio.advancedHint")}</p>
        {EDITABLE_GROUPS.map((group) => (
          <div key={group.id} className="mb-4">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-glyvex-muted-2">
              {t(`themeStudio.advancedGroups.${group.id}`)}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {group.tokens.map((token) => {
                const hex = palette.tokens[token];
                const raw = overrides[token] !== undefined && overrides[token] !== null
                  ? String(overrides[token])
                  : hex;
                return (
                  <Field key={token} label={t(`themeStudio.colorNames.${token}`)}>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={hex}
                        onChange={(e) => setOverrides((prev) => ({ ...prev, [token]: e.target.value }))}
                        className="h-9 w-12 cursor-pointer rounded-md border border-glyvex-border bg-transparent"
                      />
                      <input
                        type="text"
                        className={inputClasses}
                        value={raw}
                        onChange={(e) => setOverrides((prev) => ({ ...prev, [token]: e.target.value }))}
                        spellCheck={false}
                      />
                      {normalizeHex(raw) && overrides[token] && (
                        <span className="text-xs text-glyvex-muted-2">{t("themeStudio.custom")}</span>
                      )}
                    </div>
                  </Field>
                );
              })}
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setOverrides({})}
          disabled={Object.keys(overrides).length === 0}
          className="mt-3 inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted disabled:opacity-40"
        >
          <RotateCcw className="h-4 w-4" />
          {t("themeStudio.resetColors")}
        </button>
      </Section>

      <Section title={t("themeStudio.texturesTitle")}>
        <p className="mb-3 text-sm text-glyvex-muted">{t("themeStudio.texturesHint")}</p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => pickPreset(null)}
            className={`w-28 rounded-lg border p-2 text-xs ${
              !texture ? "border-glyvex-accent text-glyvex-text" : "border-glyvex-border text-glyvex-muted"
            }`}
          >
            <span className="block h-10 rounded border border-glyvex-border bg-glyvex-veil" />
            <span className="mt-1 block">{t("themeStudio.textureNone")}</span>
          </button>
          {TEXTURE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => pickPreset(preset)}
              className={`w-28 rounded-lg border p-2 text-xs ${
                texture?.source === "preset" && texture.file === preset.file
                  ? "border-glyvex-accent text-glyvex-text"
                  : "border-glyvex-border text-glyvex-muted"
              }`}
            >
              <span
                className="block h-10 rounded border border-glyvex-border bg-cover bg-center"
                style={{ backgroundImage: `url("${preset.url}")` }}
              />
              <span className="mt-1 block">{t(`themeStudio.textures.${preset.labelKey}`)}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`w-28 rounded-lg border p-2 text-xs ${
              texture?.source === "upload" ? "border-glyvex-accent text-glyvex-text" : "border-glyvex-border text-glyvex-muted"
            }`}
          >
            <span className="flex h-10 items-center justify-center rounded border border-dashed border-glyvex-border">
              <Image className="h-4 w-4" />
            </span>
            <span className="mt-1 block">{t("themeStudio.textureUpload")}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              pickUpload(file);
            }}
          />
        </div>
        {texture?.source === "upload" && (
          <p className="mt-2 text-xs text-glyvex-muted-2">{texture.file}</p>
        )}
        {textureError && (
          <p className="mt-2 flex items-center gap-2 text-sm text-glyvex-crit">
            <AlertTriangle className="h-4 w-4" />
            {textureError}
          </p>
        )}

        {texture && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label={t("themeStudio.textureTargets")}>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={texApp} onChange={(e) => setTexApp(e.target.checked)} />
                  {t("themeStudio.textureApp")}
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={texCards} onChange={(e) => setTexCards(e.target.checked)} />
                  {t("themeStudio.textureCards")}
                </label>
              </div>
            </Field>
            <Field label={t("themeStudio.textureScale")}>
              <div className="flex gap-2">
                {["tile", "cover"].map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    onClick={() => setTexScale(scale)}
                    className={`rounded-md border px-3 py-1.5 text-sm ${
                      texScale === scale
                        ? "border-glyvex-accent bg-glyvex-veil text-glyvex-text"
                        : "border-glyvex-border text-glyvex-muted"
                    }`}
                  >
                    {t(`themeStudio.textureScale${scale === "tile" ? "Tile" : "Cover"}`)}
                  </button>
                ))}
              </div>
            </Field>
          </div>
        )}
        {!textureActive && texture && (
          <p className="mt-2 text-xs text-glyvex-warn">{t("themeStudio.textureNoTarget")}</p>
        )}
      </Section>

      <Section title={t("themeStudio.contrastTitle")}>
        <ul className="space-y-2 text-sm">
          {visibleEvals.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-glyvex-muted">
                {t(`themeStudio.${e.labelKey}`)}{" "}
                <span className="text-glyvex-muted-2">({t(e.core ? "themeStudio.corePair" : "themeStudio.infoPair")})</span>
              </span>
              <span
                className={`rounded px-2 py-0.5 font-mono ${
                  e.ok ? "bg-glyvex-veil text-glyvex-ok" : "bg-glyvex-veil text-glyvex-crit"
                }`}
              >
                {e.ratio.toFixed(2)}:1 · {e.required}:1
              </span>
            </li>
          ))}
        </ul>
        {!coreOk && (
          <p className="mt-3 flex items-center gap-2 text-sm text-glyvex-warn">
            <AlertTriangle className="h-4 w-4" />
            {t("themeStudio.coreBlockedHint")}
          </p>
        )}
      </Section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!nameOk || saving || !coreOk}
          onClick={() => save(false)}
          className="inline-flex items-center gap-2 rounded-md bg-glyvex-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          <Save className="h-4 w-4" />
          {saving ? t("themeStudio.saving") : t("themeStudio.save")}
        </button>

        {conflict && (
          <span className="flex items-center gap-2 text-sm text-glyvex-warn">
            {t("themeStudio.conflict")}
            <button
              type="button"
              onClick={() => save(true)}
              className="rounded-md border border-glyvex-warn px-3 py-1 text-sm"
            >
              {t("themeStudio.replace")}
            </button>
          </span>
        )}

        {error && <span className="text-sm text-glyvex-crit">{error}</span>}
      </div>

      <Section title={t("themeStudio.galleryTitle")}>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <p className="min-w-64 flex-1 text-sm text-glyvex-muted">{t("themeStudio.galleryHint")}</p>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:text-glyvex-text"
          >
            <Upload className="h-4 w-4" />
            {t("themeStudio.importTheme")}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) importTheme(file);
            }}
          />
        </div>

        {importError && (
          <p className="mb-3 flex items-center gap-2 text-sm text-glyvex-crit">
            <AlertTriangle className="h-4 w-4" />
            {importError}
          </p>
        )}
        {appliedName && (
          <p className="mb-3 flex items-center gap-2 text-sm text-glyvex-ok">
            <CheckCircle2 className="h-4 w-4" />
            {t("themeStudio.galleryApplied", { name: appliedName })}
          </p>
        )}
        {deletedName && (
          <p className="mb-3 flex items-center gap-2 text-sm text-glyvex-ok">
            <CheckCircle2 className="h-4 w-4" />
            {t("themeStudio.galleryDeleted", { name: deletedName })}
          </p>
        )}

        {gallery.length === 0 ? (
          <p className="text-sm text-glyvex-muted-2">{t("themeStudio.galleryEmpty")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {gallery.map((card) => {
              const active = getStoredTheme() === card.name;
              return (
                <div
                  key={card.name}
                  className={`rounded-lg border p-3 ${
                    active ? "border-glyvex-accent/60 bg-glyvex-veil" : "border-glyvex-border"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="h-10 w-10 rounded border border-glyvex-border"
                      style={{ backgroundColor: card.swatch }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-glyvex-text">{card.name}</p>
                      <p className="text-xs text-glyvex-muted-2">
                        {new Date(card.mtime * 1000).toLocaleDateString()}
                        {active && ` · ${t("themeStudio.galleryActive")}`}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => applyCard(card)}
                      disabled={active}
                      className="rounded-md border border-glyvex-accent/50 px-2.5 py-1 text-glyvex-text hover:bg-glyvex-veil disabled:opacity-40"
                    >
                      {t("themeStudio.galleryApply")}
                    </button>
                    {card.hasRecipe ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openCard(card)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-glyvex-border px-2.5 py-1 text-glyvex-muted hover:text-glyvex-text"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          {t("themeStudio.galleryOpen")}
                        </button>
                        <button
                          type="button"
                          onClick={() => exportCard(card)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-glyvex-border px-2.5 py-1 text-glyvex-muted hover:text-glyvex-text"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t("themeStudio.galleryExport")}
                        </button>
                      </>
                    ) : (
                      <span className="text-glyvex-muted-2">{t("themeStudio.galleryNoRecipe")}</span>
                    )}
                    {confirmDelete === card.name ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-glyvex-muted">
                          {t("themeStudio.galleryDeleteAsk", { name: card.name })}
                        </span>
                        <button
                          type="button"
                          onClick={() => deleteCard(card)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-glyvex-crit/60 px-2.5 py-1 text-glyvex-crit hover:bg-glyvex-crit/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("themeStudio.galleryDeleteConfirm")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete("")}
                          className="rounded-md border border-glyvex-border px-2.5 py-1 text-glyvex-muted hover:text-glyvex-text"
                        >
                          {t("themeStudio.galleryDeleteCancel")}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(card.name)}
                        className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-glyvex-border px-2.5 py-1 text-glyvex-muted-2 hover:border-glyvex-crit/60 hover:text-glyvex-crit"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t("themeStudio.galleryDelete")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <p className="text-xs text-glyvex-muted-2">{t("themeStudio.previewNote")}</p>
    </div>
  );
}
