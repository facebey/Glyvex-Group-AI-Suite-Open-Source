import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Download, Palette, Save, Trash2, Upload } from "lucide-react";
import Section from "./ui/Section.jsx";
import Field from "./ui/Field.jsx";
import { useTranslation } from "react-i18next";
import { formInputClasses as inputClasses } from "../lib/styles.js";
import {
  BRAND_CHANGED_EVENT,
  MAX_LOGO_UPLOAD_BYTES,
  buildBrandExport,
  deleteBrand,
  parseBrandExport,
  postBrand,
  sanitizeLogoFileName,
} from "../lib/brand.js";

/**
 * Sección "Marca (white-label)" de Config (BR-1 Etapa 2). La marca NO vive en
 * config.json: es su propio archivo (data/brand/brand.json) y se guarda de
 * inmediato con POST /api/brand, como el Estudio con sus temas — por eso la
 * sección tiene sus propios botones y no espera al Guardar de la página.
 *
 * Tras un guardado/borrado se emite BRAND_CHANGED_EVENT: el App abierto
 * recarga la marca (título, About) sin reiniciar; el splash la tomará en el
 * próximo arranque desde su propia cache.
 */
export default function BrandSettings() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [brand, setBrand] = useState(null); // respuesta pública de GET /api/brand
  const [externalThemes, setExternalThemes] = useState([]);
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [theme, setTheme] = useState("light");
  // Logo: upload nuevo {name, data(base64), previewUrl} | null, y pedidos
  // explícitos del usuario sobre el logo existente (el backend conserva el
  // logo si el payload no menciona "logo"; lo borra solo con logo:null).
  const [logoUpload, setLogoUpload] = useState(null);
  const [logoRemoved, setLogoRemoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { type: "success"|"error"|"info", text }
  const logoInputRef = useRef(null);
  const importInputRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/brand")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data || data.present !== true) return;
        setBrand(data);
        setName(data.name || "");
        setTagline(data.tagline || "");
        setTheme(data.theme || "light");
      })
      .catch(() => {});
    fetch("/api/themes")
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setExternalThemes(data?.themes || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const hasLogo = Boolean(logoUpload) || (Boolean(brand?.logo) && !logoRemoved);

  function onLogoPicked(file) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setMsg({ type: "error", text: t("config.brand.logoBadType") });
      return;
    }
    if (file.size > MAX_LOGO_UPLOAD_BYTES) {
      setMsg({ type: "error", text: t("config.brand.logoTooBig") });
      return;
    }
    const fileName = sanitizeLogoFileName(file.name, file.type);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.split(",")[1] || "";
      setLogoUpload({ name: fileName, data: base64, previewUrl: dataUrl });
      setLogoRemoved(false);
      setMsg(null);
    };
    reader.readAsDataURL(file);
  }

  async function onSave() {
    if (!name.trim()) {
      setMsg({ type: "error", text: t("config.brand.nameMissing") });
      return;
    }
    setBusy(true);
    setMsg(null);
    const payload = { name: name.trim(), theme, tagline: tagline.trim() || null };
    if (logoUpload) payload.logo = { name: logoUpload.name, data: logoUpload.data };
    else if (logoRemoved) payload.logo = null;
    // Sin mención de logo: el backend conserva el existente.
    try {
      const res = await postBrand(payload);
      if (res.ok) {
        window.dispatchEvent(new CustomEvent(BRAND_CHANGED_EVENT));
        // Recargar la vista pública desde el backend (trae hasLogo real).
        const view = await fetch("/api/brand").then((r) => r.json());
        setBrand(view?.present === true ? view : null);
        setLogoUpload(null);
        setLogoRemoved(false);
        setMsg({ type: "success", text: t("config.brand.saved") });
      } else {
        setMsg({ type: "error", text: `${t("config.brand.saveError")} ${res.detail || ""}`.trim() });
      }
    } catch {
      setMsg({ type: "error", text: t("config.brand.saveError") });
    } finally {
      setBusy(false);
    }
  }

  async function onRemove() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await deleteBrand();
      if (res.ok) {
        window.dispatchEvent(new CustomEvent(BRAND_CHANGED_EVENT));
        setBrand(null);
        setName("");
        setTagline("");
        setLogoUpload(null);
        setLogoRemoved(false);
        setMsg({ type: "success", text: t("config.brand.removed") });
      } else {
        setMsg({ type: "error", text: t("config.brand.removeError") });
      }
    } catch {
      setMsg({ type: "error", text: t("config.brand.removeError") });
    } finally {
      setBusy(false);
    }
  }

  async function onExport() {
    if (!brand) return;
    try {
      let logo = null;
      if (brand.logo) {
        // El logo se empaqueta desde su propio GET: base64 espejo del upload.
        const res = await fetch(`/api/brand/logo?cb=${Date.now()}`);
        if (res.ok) {
          const blob = await res.blob();
          const b64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[blob.type] || "png";
          logo = { name: `logo.${ext}`, data: b64 };
        }
      }
      const json = buildBrandExport({
        name: brand.name,
        theme: brand.theme,
        tagline: brand.tagline || null,
        logo,
      });
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${brand.name}.glyvexbrand.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setMsg({ type: "error", text: t("config.brand.exportError") });
    }
  }

  async function onImportFile(file) {
    if (!file) return;
    try {
      const parsed = parseBrandExport(await file.text());
      if (!parsed.ok) {
        setMsg({ type: "error", text: t("config.brand.importError") });
        return;
      }
      setName(parsed.brand.name);
      setTheme(parsed.brand.theme);
      setTagline(parsed.brand.tagline || "");
      if (parsed.brand.logo) {
        const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }[
          parsed.brand.logo.name.toLowerCase().split(".").pop()
        ];
        setLogoUpload({
          name: parsed.brand.logo.name,
          data: parsed.brand.logo.data,
          previewUrl: `data:${mime};base64,${parsed.brand.logo.data}`,
        });
        setLogoRemoved(false);
      }
      setMsg({ type: "info", text: t("config.brand.imported") });
    } catch {
      setMsg({ type: "error", text: t("config.brand.importError") });
    }
  }

  return (
    <Section title={t("config.brand.section")}>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`px-2 py-0.5 rounded border text-xs font-medium ${
            brand
              ? "border-emerald-500/40 text-emerald-300 bg-emerald-500/10"
              : "border-glyvex-border-soft text-glyvex-muted"
          }`}
        >
          {brand ? t("config.brand.activeBadge") : t("config.brand.noneBadge")}
        </span>
      </div>
      <p className="text-xs text-glyvex-muted">{t("config.brand.hint")}</p>

      <div className="grid grid-cols-2 gap-4">
        <Field label={t("config.brand.nameLabel")}>
          <input
            type="text"
            maxLength={48}
            className={inputClasses}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("config.brand.namePlaceholder")}
          />
        </Field>
        <Field label={t("config.brand.themeLabel")} hint={t("config.brand.themeHint")}>
          <select className={inputClasses} value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="dark">{t("config.appPrefs.themeDark")}</option>
            <option value="light">{t("config.appPrefs.themeLight")}</option>
            <option value="carbon">{t("config.appPrefs.themeCarbon")}</option>
            <option value="metallic">{t("config.appPrefs.themeMetallic")}</option>
            <option value="matrix">{t("config.appPrefs.themeMatrix")}</option>
            <optgroup label={t("config.appPrefs.themeExternalGroup")}>
              {externalThemes.length === 0 ? (
                <option value="__none__" disabled>
                  {t("config.appPrefs.themeExternalNone")}
                </option>
              ) : (
                externalThemes.map((x) => (
                  <option key={x.name} value={x.name}>
                    {x.name}
                  </option>
                ))
              )}
            </optgroup>
          </select>
          <button
            type="button"
            onClick={() => navigate("/themes")}
            className="mt-2 inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:border-glyvex-accent hover:text-glyvex-text"
          >
            <Palette className="h-4 w-4" />
            {t("config.brand.themeStudio")}
          </button>
        </Field>
      </div>

      <Field label={t("config.brand.taglineLabel")}>
        <input
          type="text"
          maxLength={120}
          className={inputClasses}
          value={tagline}
          onChange={(e) => setTagline(e.target.value)}
        />
      </Field>

      <div className="block">
        <span className="block text-sm text-glyvex-muted mb-1">{t("config.brand.logoLabel")}</span>
        {/* No Field: un <label> envolvería el input file y el botón abriría el
            picker dos veces (activación del label + click programático). */}
        <div className="flex flex-wrap items-center gap-3">
          {logoUpload ? (
            <img
              src={logoUpload.previewUrl}
              alt=""
              width={56}
              height={56}
              className="rounded-lg object-contain border border-glyvex-border-soft"
            />
          ) : hasLogo ? (
            <img
              src={`/api/brand/logo?cb=${Date.now()}`}
              alt=""
              width={56}
              height={56}
              className="rounded-lg object-contain border border-glyvex-border-soft"
            />
          ) : null}
          <button
            type="button"
            onClick={() => logoInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:border-glyvex-accent hover:text-glyvex-text"
          >
            {t("config.brand.logoPick")}
          </button>
          {hasLogo && (
            <button
              type="button"
              onClick={() => {
                setLogoUpload(null);
                setLogoRemoved(true);
              }}
              className="text-xs text-glyvex-muted hover:text-glyvex-text underline"
            >
              {t("config.brand.logoRemove")}
            </button>
          )}
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              onLogoPicked(file);
            }}
          />
        </div>
        <span className="block text-xs text-glyvex-muted/70 mt-1">{t("config.brand.logoKeepHint")}</span>
      </div>

      {msg && (
        <p
          className={`text-xs ${
            msg.type === "error"
              ? "text-red-400"
              : msg.type === "success"
                ? "text-emerald-400"
                : "text-glyvex-muted"
          }`}
        >
          {msg.text}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onSave}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-md bg-glyvex-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {busy ? t("config.brand.saving") : t("config.brand.save")}
        </button>
        {brand && (
          <button
            type="button"
            onClick={onRemove}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:border-red-400/60 hover:text-red-300 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {t("config.brand.remove")}
          </button>
        )}
        {brand && (
          <>
            <button
              type="button"
              onClick={onExport}
              className="inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:border-glyvex-accent hover:text-glyvex-text"
            >
              <Download className="h-4 w-4" />
              {t("config.brand.export")}
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-md border border-glyvex-border px-3 py-1.5 text-sm text-glyvex-muted hover:border-glyvex-accent hover:text-glyvex-text"
            >
              <Upload className="h-4 w-4" />
              {t("config.brand.import")}
            </button>
          </>
        )}
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            onImportFile(file);
          }}
        />
      </div>

      <p className="text-xs text-glyvex-muted/70">{t("config.brand.applyNote")}</p>
    </Section>
  );
}