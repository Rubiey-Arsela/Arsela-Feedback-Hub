import { useEffect, useRef, useState } from "preact/hooks";
import {
  ApiError,
  PLATFORM_LABELS,
  request,
  type AdminApp,
  type AdminInstallOption,
  type Config,
  type Domain,
  type Override,
  type Person,
  type PersonApp,
  type Platform,
} from "./api";
import { AppIcon, PoweredBy, SignInScreen, SrOnly } from "./ui";

const PLATFORMS: Platform[] = ["ios", "android", "windows", "macos", "web"];

/** Keep in step with BUILTIN_ICONS in src/worker/apps.ts. */
const ICONS: { key: string; label: string; src: string }[] = [
  {
    key: "feedback-hub",
    label: "Arsela Feedback Hub (approved logo)",
    src: "/brand/feedback-hub-icon.png",
  },
  {
    key: "coprojecta",
    label: "CoProjecta (temporary)",
    src: "/icons/coprojecta.svg",
  },
  {
    key: "coordinatra",
    label: "Coordinatra (temporary)",
    src: "/icons/coordinatra.svg",
  },
  {
    key: "weekly-brief",
    label: "Maida Vale Weekly Brief (temporary)",
    src: "/icons/weekly-brief.svg",
  },
  {
    key: "mmc",
    label: "MMC (logo from mmc.com.my)",
    src: "/icons/mmc.png",
  },
  {
    key: "costentra",
    label: "Costentra (logo from its site)",
    src: "/icons/costentra.png",
  },
  {
    key: "wirasafe",
    label: "WiraSafe (temporary)",
    src: "/icons/wirasafe.svg",
  },
  {
    key: "beacon",
    label: "Beacon by Arsela (logo from its site)",
    src: "/icons/beacon.png",
  },
  {
    key: "haqsatara",
    label: "Haqsetara (logo from its site)",
    src: "/icons/haqsetara.png",
  },
  {
    key: "evolusi",
    label: "Evolusi Learning (logo from its site)",
    src: "/icons/evolusi.png",
  },
  {
    key: "comentrix",
    label: "Comentrix (logo from its site)",
    src: "/icons/comentrix.png",
  },
];

const URL_LABELS: Record<Platform, string> = {
  ios: "App Store link (apps.apple.com or testflight.apple.com)",
  android: "Google Play link (play.google.com)",
  windows: "Windows download link (https)",
  macos: "Mac download link (https)",
  web: "Install guide link (optional, https)",
};

interface Draft {
  name: string;
  description: string;
  category: string;
  link_source: "custom" | "feedback_hub";
  launch_url: string;
  pending_note: string;
  icon: string;
  featured: boolean;
  visible: boolean;
  open_to_all: boolean;
  demo: boolean;
  domains: string[];
  options: Record<Platform, AdminInstallOption & { enabled: boolean }>;
}

function toDraft(a: AdminApp | null): Draft {
  const options = {} as Draft["options"];
  for (const p of PLATFORMS) {
    const o = a?.install_options.find((x) => x.platform === p);
    options[p] = {
      platform: p,
      url: o?.url ?? "",
      instructions: o?.instructions ?? "",
      verified: o?.verified ?? false,
      enabled: !!o,
    };
  }
  return {
    name: a?.name ?? "",
    description: a?.description ?? "",
    category: a?.category ?? "",
    link_source: a?.link_source ?? "custom",
    launch_url: a?.launch_url ?? "",
    pending_note: a?.pending_note ?? "Link to be confirmed",
    icon: a?.icon ?? "",
    featured: a?.featured ?? false,
    visible: a?.visible ?? true,
    open_to_all: a?.open_to_all ?? false,
    demo: a?.demo ?? false,
    domains: a?.domains ?? [],
    options,
  };
}

function fromDraft(d: Draft) {
  return {
    name: d.name,
    description: d.description,
    category: d.category,
    link_source: d.link_source,
    launch_url: d.link_source === "feedback_hub" ? "" : d.launch_url,
    pending_note: d.pending_note,
    icon: d.icon,
    featured: d.featured,
    visible: d.visible,
    open_to_all: d.open_to_all,
    demo: d.demo,
    domains: d.domains,
    install_options: PLATFORMS.filter((p) => d.options[p].enabled).map((p) => {
      const { enabled: _e, ...o } = d.options[p];
      return o;
    }),
  };
}

interface SignInClient {
  client_id: string;
  redirect_uris: string[];
  post_logout_redirect_uris: string[];
  has_secret: boolean;
  created_at: string;
  updated_at: string;
}

const lines = (s: string) =>
  s
    .split(/\s+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** "Sign in with Arsela" for one app: the details its developer needs, and its client secret (shown once). */
function SignInSettings({ app }: { app: AdminApp }) {
  const [client, setClient] = useState<SignInClient | null | undefined>(
    undefined,
  );
  const [issuer, setIssuer] = useState("");
  const [redirects, setRedirects] = useState("");
  const [logouts, setLogouts] = useState("");
  const [withSecret, setWithSecret] = useState(true);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const base = `/api/admin/apps/${app.id}/sign-in`;

  const show = (c: SignInClient | null) => {
    setClient(c);
    setRedirects(c?.redirect_uris.join("\n") ?? "");
    setLogouts(c?.post_logout_redirect_uris.join("\n") ?? "");
    setWithSecret(c ? c.has_secret : true);
  };
  useEffect(() => {
    request<{ client: SignInClient | null; issuer: string }>("GET", base)
      .then((r) => {
        setIssuer(r.issuer);
        show(r.client);
      })
      .catch((e) =>
        setError(
          e instanceof ApiError
            ? e.message
            : "Could not load sign-in settings.",
        ),
      );
  }, [app.id]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Could not save. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const r = await request<{ client: SignInClient; secret: string | null }>(
        "PUT",
        base,
        {
          redirect_uris: lines(redirects),
          post_logout_redirect_uris: lines(logouts),
          with_secret: withSecret,
        },
      );
      show(r.client);
      setSecret(r.secret);
      setStatus(
        client
          ? "Sign-in settings saved."
          : `Sign in with Arsela is on for ${app.name}.`,
      );
    });
  const rotate = () =>
    run(async () => {
      if (
        !confirm(
          `Make a new client secret for ${app.name}? The old one stops working straight away, so ${app.name} must be updated with the new one.`,
        )
      )
        return;
      const r = await request<{ client: SignInClient; secret: string }>(
        "POST",
        `${base}/secret`,
      );
      show(r.client);
      setSecret(r.secret);
      setStatus("New client secret made.");
    });
  const off = () =>
    run(async () => {
      if (
        !confirm(
          `Turn off Sign in with Arsela for ${app.name}? People will not be able to sign in to it through the App Hub until it is turned on again.`,
        )
      )
        return;
      await request("DELETE", base);
      show(null);
      setSecret(null);
      setStatus("Sign in with Arsela is off for this app.");
    });

  return (
    <section class="box stack sign-in-box" aria-labelledby="sia-title">
      <h3 id="sia-title">Sign in with Arsela</h3>
      <p class="muted small">
        Lets {app.name} hand sign-in to the App Hub, so staff who are signed in
        here go straight in, and only people who may open it (see “Who can open
        it”) get in. {app.name} has to be changed to use it; give its developer
        the details below.
      </p>
      {client === undefined && !error && <p class="muted small">Loading…</p>}
      {client !== undefined && (
        <>
          {client && (
            <dl>
              <dt>Issuer</dt>
              <dd>{issuer}</dd>
              <dt>Discovery</dt>
              <dd>{issuer}/.well-known/openid-configuration</dd>
              <dt>Client ID</dt>
              <dd>{client.client_id}</dd>
              <dt>Client secret</dt>
              <dd>
                {client.has_secret
                  ? "Set (shown only when it is made)"
                  : "None: browser app using PKCE only"}
              </dd>
            </dl>
          )}
          {secret && (
            <div class="alert alert-warn stack" role="status">
              <strong>
                Copy this client secret now. It will not be shown again.
              </strong>
              <span class="secret">{secret}</span>
              <span class="small">
                Store it as a secret in {app.name}’s server settings, never in
                its code or web pages.
              </span>
            </div>
          )}
          <label class="field">
            <span class="req">Sign-in return addresses</span>{" "}
            <span class="hint">
              One per line, exactly as {app.name} sends them, e.g.
              https://app.example.com/auth/callback
            </span>
            <textarea
              rows={2}
              value={redirects}
              onInput={(e) => setRedirects(e.currentTarget.value)}
            />
          </label>
          <label class="field">
            Sign-out return addresses{" "}
            <span class="hint">
              Optional. Where people may be sent after signing out.
            </span>
            <textarea
              rows={2}
              value={logouts}
              onInput={(e) => setLogouts(e.currentTarget.value)}
            />
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={withSecret}
              onChange={(e) => setWithSecret(e.currentTarget.checked)}
            />{" "}
            {app.name} has its own server and uses a client secret (recommended)
          </label>
          <p class="sr-only" role="status" aria-live="polite">
            {status}
          </p>
          {status && (
            <p class="alert alert-ok" aria-hidden="true">
              {status}
            </p>
          )}
          {error && (
            <p class="alert alert-error" role="alert">
              {error}
            </p>
          )}
          <div class="row">
            <button
              type="button"
              class="btn btn-primary"
              disabled={busy}
              onClick={save}
            >
              {client ? "Save sign-in settings" : "Turn on Sign in with Arsela"}
            </button>
            {client?.has_secret && (
              <button
                type="button"
                class="btn"
                disabled={busy}
                onClick={rotate}
              >
                New client secret
              </button>
            )}
            <span class="spacer" />
            {client && (
              <button
                type="button"
                class="btn btn-danger"
                disabled={busy}
                onClick={off}
              >
                Turn off
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function AppForm({
  app,
  config,
  onDone,
}: {
  app: AdminApp | null;
  config: Config;
  onDone: (message: string) => void;
}) {
  const [d, setD] = useState<Draft>(() => toDraft(app));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [domains, setDomains] = useState<Domain[] | null>(null);
  useEffect(() => {
    request<{ domains: Domain[] }>("GET", "/api/admin/domains")
      .then((r) => setDomains(r.domains))
      .catch(() => setDomains([]));
  }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => heading.current?.focus(), []);
  useEffect(
    () => () => void (preview && URL.revokeObjectURL(preview)),
    [preview],
  );
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) =>
    setD((x) => ({ ...x, [k]: v }));
  const setOpt = (p: Platform, patch: Partial<Draft["options"][Platform]>) =>
    setD((x) => ({
      ...x,
      options: { ...x.options, [p]: { ...x.options[p], ...patch } },
    }));

  const pickFile = (f: File | null) => {
    setError("");
    if (f && !["image/png", "image/jpeg", "image/webp"].includes(f.type))
      return setError("Upload a PNG, JPEG or WebP image.");
    if (f && f.size > 256 * 1024)
      return setError("Logos must be 256 KB or smaller.");
    setFile(f);
    setRemoveLogo(false);
    setPreview(f ? URL.createObjectURL(f) : null);
  };

  const iconPreview =
    preview ??
    (app?.has_logo && !removeLogo
      ? app.logo_url
      : (ICONS.find((i) => i.key === d.icon)?.src ?? null));

  const save = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = fromDraft(d);
      const saved = app
        ? await request<{ app: AdminApp }>(
            "PUT",
            `/api/admin/apps/${app.id}`,
            body,
          )
        : await request<{ app: AdminApp }>("POST", "/api/admin/apps", body);
      if (file)
        await request("PUT", `/api/admin/apps/${saved.app.id}/logo`, file);
      else if (removeLogo && app?.has_logo)
        await request("DELETE", `/api/admin/apps/${saved.app.id}/logo`);
      onDone(app ? `${saved.app.name} saved.` : `${saved.app.name} added.`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not save. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (
      !app ||
      !confirm(`Delete ${app.name} from the App Hub? This cannot be undone.`)
    )
      return;
    setBusy(true);
    try {
      await request("DELETE", `/api/admin/apps/${app.id}`);
      onDone(`${app.name} deleted.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete.");
      setBusy(false);
    }
  };

  return (
    <div class="stack">
      <form class="admin-form stack" onSubmit={save} noValidate>
        <div class="row">
          <h2 tabIndex={-1} ref={heading}>
            {app ? `Edit ${app.name}` : "Add an app"}
          </h2>
          <span class="spacer" />
          <button type="button" class="btn" onClick={() => onDone("")}>
            Cancel
          </button>
        </div>

        <fieldset class="box stack">
          <legend>Card</legend>
          <div class="grid2">
            <label class="field">
              <span class="req">App name</span>
              <input
                type="text"
                required
                maxLength={60}
                value={d.name}
                onInput={(e) => set("name", e.currentTarget.value)}
              />
            </label>
            <label class="field">
              Category{" "}
              <span class="hint">Optional label, e.g. Finance or Safety</span>
              <input
                type="text"
                maxLength={30}
                value={d.category}
                onInput={(e) => set("category", e.currentTarget.value)}
              />
            </label>
          </div>
          <label class="field">
            Description{" "}
            <span class="hint">
              One or two sentences on what staff use it for (up to 200
              characters)
            </span>
            <input
              type="text"
              maxLength={200}
              value={d.description}
              onInput={(e) => set("description", e.currentTarget.value)}
            />
          </label>
          <div class="icon-row">
            <AppIcon name={d.name || "?"} src={iconPreview} size={64} />
            <div class="stack grow">
              <label class="field">
                Built-in icon{" "}
                <span class="hint">
                  Used when no logo is uploaded. With none, a lettered tile is
                  shown.
                </span>
                <select
                  value={d.icon}
                  onChange={(e) => set("icon", e.currentTarget.value)}
                >
                  <option value="">None (lettered tile)</option>
                  {ICONS.map((i) => (
                    <option key={i.key} value={i.key}>
                      {i.label}
                    </option>
                  ))}
                </select>
              </label>
              <label class="field">
                Upload approved logo{" "}
                <span class="hint">
                  PNG, JPEG or WebP, square, up to 256 KB
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => pickFile(e.currentTarget.files?.[0] ?? null)}
                />
              </label>
              {app?.has_logo && !file && (
                <label class="check">
                  <input
                    type="checkbox"
                    checked={removeLogo}
                    onChange={(e) => setRemoveLogo(e.currentTarget.checked)}
                  />{" "}
                  Remove the uploaded logo
                </label>
              )}
            </div>
          </div>
        </fieldset>

        <fieldset class="box stack">
          <legend>Link</legend>
          <label class="check">
            <input
              type="checkbox"
              checked={d.link_source === "feedback_hub"}
              onChange={(e) =>
                set(
                  "link_source",
                  e.currentTarget.checked ? "feedback_hub" : "custom",
                )
              }
            />{" "}
            Use the configured Feedback Hub address
            {config.feedback_url && (
              <span class="hint"> ({config.feedback_url})</span>
            )}
          </label>
          {d.link_source === "custom" && (
            <>
              <label class="field">
                Launch URL{" "}
                <span class="hint">
                  Full https:// address. Leave empty to show a placeholder card.
                </span>
                <input
                  type="url"
                  inputMode="url"
                  maxLength={500}
                  placeholder="https://"
                  value={d.launch_url}
                  onInput={(e) => set("launch_url", e.currentTarget.value)}
                />
              </label>
              {!d.launch_url.trim() && (
                <label class="field">
                  Placeholder text{" "}
                  <span class="hint">
                    Shown instead of “Open app” until there is a link
                  </span>
                  <input
                    type="text"
                    maxLength={60}
                    value={d.pending_note}
                    onInput={(e) => set("pending_note", e.currentTarget.value)}
                  />
                </label>
              )}
            </>
          )}
          <label class="check">
            <input
              type="checkbox"
              checked={d.visible}
              onChange={(e) => set("visible", e.currentTarget.checked)}
            />{" "}
            Visible in the directory
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={d.featured}
              onChange={(e) => set("featured", e.currentTarget.checked)}
            />{" "}
            Highlight this card
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={d.demo}
              onChange={(e) => set("demo", e.currentTarget.checked)}
            />{" "}
            Demo app (shows a “Demo” badge, e.g. for presentations)
          </label>
        </fieldset>

        <fieldset class="box stack">
          <legend>Who can open it</legend>
          <p class="muted small">
            Everyone can see this card. These settings decide who gets “Open
            app”. Admins can always open it. To allow or block one person, use
            the People tab.
          </p>
          <label class="check">
            <input
              type="checkbox"
              checked={d.open_to_all}
              onChange={(e) => set("open_to_all", e.currentTarget.checked)}
            />{" "}
            Everyone, including people who are not signed in
          </label>
          {!d.open_to_all && (
            <div
              class="stack indent"
              role="group"
              aria-label="Companies whose staff can open it"
            >
              <span class="small">
                Staff of these companies (by email address):
              </span>
              {!domains && <span class="muted small">Loading companies…</span>}
              {domains?.map((dm) => (
                <label class="check" key={dm.domain}>
                  <input
                    type="checkbox"
                    checked={d.domains.includes(dm.domain)}
                    onChange={(e) =>
                      set(
                        "domains",
                        e.currentTarget.checked
                          ? [...d.domains, dm.domain]
                          : d.domains.filter((x) => x !== dm.domain),
                      )
                    }
                  />{" "}
                  {dm.label} <span class="hint">@{dm.domain}</span>
                </label>
              ))}
              {domains && !d.domains.length && (
                <p class="alert alert-warn small">
                  Only admins and people you allow on the People tab will be
                  able to open it.
                </p>
              )}
            </div>
          )}
        </fieldset>

        <fieldset class="box stack">
          <legend>Install options</legend>
          <p class="muted small">
            Optional. “Open app” stays the main action. Staff see “Install
            options” only for options marked as checked and approved, and only
            for the platforms listed here.
          </p>
          {PLATFORMS.map((p) => {
            const o = d.options[p];
            return (
              <div class="install-edit" key={p}>
                <label class="check">
                  <input
                    type="checkbox"
                    checked={o.enabled}
                    onChange={(e) =>
                      setOpt(p, { enabled: e.currentTarget.checked })
                    }
                  />{" "}
                  {PLATFORM_LABELS[p].title}
                </label>
                {o.enabled && (
                  <div class="stack indent">
                    <label class="field">
                      {URL_LABELS[p]}
                      <input
                        type="url"
                        inputMode="url"
                        maxLength={500}
                        placeholder="https://"
                        value={o.url}
                        onInput={(e) =>
                          setOpt(p, { url: e.currentTarget.value })
                        }
                      />
                    </label>
                    {p === "web" && (
                      <label class="field">
                        <span class="req">Instructions</span>
                        <textarea
                          maxLength={600}
                          placeholder="For example: On iPhone, open the app in Safari, tap Share, then Add to Home Screen. In Chrome or Edge, choose Install from the address bar."
                          value={o.instructions}
                          onInput={(e) =>
                            setOpt(p, { instructions: e.currentTarget.value })
                          }
                        />
                      </label>
                    )}
                    <label class="check">
                      <input
                        type="checkbox"
                        checked={o.verified}
                        onChange={(e) =>
                          setOpt(p, { verified: e.currentTarget.checked })
                        }
                      />{" "}
                      I have checked this option and it is approved to show to
                      staff
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>

        {error && (
          <p
            class="alert alert-error"
            role="alert"
            tabIndex={-1}
            ref={errorRef}
          >
            {error}
          </p>
        )}
        <div class="row">
          <button type="submit" class="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : app ? "Save changes" : "Add app"}
          </button>
          <button type="button" class="btn" onClick={() => onDone("")}>
            Cancel
          </button>
          <span class="spacer" />
          {app && !app.visible && (
            <button
              type="button"
              class="btn btn-danger"
              onClick={remove}
              disabled={busy}
            >
              Delete app
            </button>
          )}
        </div>
      </form>
      {app && <SignInSettings app={app} />}
    </div>
  );
}

function accessSummary(a: AdminApp, labels: Map<string, string>) {
  if (a.open_to_all) return "Open to everyone";
  if (!a.domains.length) return "Admins and chosen people only";
  return a.domains.map((d) => labels.get(d) ?? d).join(", ");
}

function AppList({ config }: { config: Config }) {
  const [apps, setApps] = useState<AdminApp[] | null>(null);
  const [domainLabels, setDomainLabels] = useState<Map<string, string>>(
    new Map(),
  );
  useEffect(() => {
    request<{ domains: Domain[] }>("GET", "/api/admin/domains")
      .then((r) =>
        setDomainLabels(new Map(r.domains.map((d) => [d.domain, d.label]))),
      )
      .catch(() => undefined);
  }, []);
  const [editing, setEditing] = useState<AdminApp | "new" | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    request<{ apps: AdminApp[] }>("GET", "/api/admin/apps")
      .then((r) => setApps(r.apps))
      .catch((e) =>
        setError(e instanceof ApiError ? e.message : "Could not load apps."),
      );
  useEffect(() => void load(), []);

  const move = async (index: number, delta: number) => {
    if (!apps) return;
    const next = [...apps];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    setApps(next);
    setError("");
    try {
      await request("POST", "/api/admin/reorder", {
        ids: next.map((a) => a.id),
      });
      setStatus(
        `${item.name} moved to position ${index + delta + 1} of ${next.length}.`,
      );
      // Keep focus on the control that was used (or its pair once the item reaches an end).
      requestAnimationFrame(() => {
        const dir = delta < 0 ? "up" : "down";
        const btn = document.getElementById(
          `${dir}-${item.id}`,
        ) as HTMLButtonElement | null;
        (btn && !btn.disabled
          ? btn
          : (document.getElementById(
              `${dir === "up" ? "down" : "up"}-${item.id}`,
            ) as HTMLButtonElement | null)
        )?.focus();
      });
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "Could not save the new order.",
      );
      load();
    }
  };

  const toggle = async (a: AdminApp) => {
    setError("");
    try {
      await request("PATCH", `/api/admin/apps/${a.id}`, {
        visible: !a.visible,
      });
      setStatus(
        `${a.name} is now ${a.visible ? "hidden from" : "shown in"} the directory.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not update.");
    }
  };

  if (editing) {
    return (
      <AppForm
        app={editing === "new" ? null : editing}
        config={config}
        onDone={(msg) => {
          const id = editing === "new" ? null : editing.id;
          setEditing(null);
          setStatus(msg);
          load().then(() =>
            requestAnimationFrame(() =>
              (id
                ? document.getElementById(`edit-${id}`)
                : document.getElementById("add-app")
              )?.focus(),
            ),
          );
        }}
      />
    );
  }

  return (
    <div class="stack">
      <div class="row">
        <h2>Apps in the directory</h2>
        <span class="spacer" />
        <button
          id="add-app"
          type="button"
          class="btn btn-primary"
          onClick={() => setEditing("new")}
        >
          Add app
        </button>
      </div>
      <p class="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      {status && (
        <p class="alert alert-ok" aria-hidden="true">
          {status}
        </p>
      )}
      {error && (
        <p class="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {!apps && !error && <p class="muted">Loading…</p>}
      {apps && (
        <ol class="admin-list">
          {apps.map((a, i) => {
            const verified = a.install_options.filter((o) => o.verified).length;
            const pending = a.install_options.length - verified;
            return (
              <li
                key={a.id}
                class={`admin-row${a.visible ? "" : " is-hidden"}`}
                data-app={a.name}
              >
                <AppIcon name={a.name} src={a.logo_url} size={44} />
                <div class="admin-info">
                  <strong>{a.name}</strong>
                  <span class="small muted">
                    {a.description || "(no description)"}
                  </span>
                  <span class="small link-text">
                    {a.resolved_url ?? a.pending_note ?? "No link"}
                  </span>
                  <span class="tags">
                    {!a.visible && <span class="tag tag-warn">Hidden</span>}
                    {a.featured && <span class="tag">Highlighted</span>}
                    {a.demo && <span class="tag tag-demo">Demo</span>}
                    {!a.resolved_url && (
                      <span class="tag tag-warn">No link yet</span>
                    )}
                    {a.link_source === "feedback_hub" && (
                      <span class="tag">Feedback Hub address</span>
                    )}
                    <span class="tag tag-access">
                      {accessSummary(a, domainLabels)}
                    </span>
                    {a.category && <span class="tag">{a.category}</span>}
                    {verified > 0 && (
                      <span class="tag tag-ok">
                        {verified} install option{verified > 1 ? "s" : ""}
                      </span>
                    )}
                    {pending > 0 && (
                      <span class="tag tag-warn">
                        {pending} not yet approved
                      </span>
                    )}
                  </span>
                </div>
                <div class="admin-actions">
                  <button
                    id={`up-${a.id}`}
                    type="button"
                    class="btn btn-sm"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <span aria-hidden="true">↑</span>
                    <SrOnly>Move {a.name} up</SrOnly>
                  </button>
                  <button
                    id={`down-${a.id}`}
                    type="button"
                    class="btn btn-sm"
                    disabled={i === apps.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <span aria-hidden="true">↓</span>
                    <SrOnly>Move {a.name} down</SrOnly>
                  </button>
                  <button
                    id={`edit-${a.id}`}
                    type="button"
                    class="btn btn-sm"
                    onClick={() => setEditing(a)}
                  >
                    Edit<SrOnly> {a.name}</SrOnly>
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    onClick={() => toggle(a)}
                  >
                    {a.visible ? "Hide" : "Show"}
                    <SrOnly> {a.name}</SrOnly>
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

const REASONS: Record<PersonApp["reason"], string> = {
  admin: "Admin",
  blocked: "Blocked for this person",
  granted: "Allowed for this person",
  everyone: "Open to everyone",
  domain: "Allowed for their company",
  none: "Not allowed for their company",
  signed_out: "Not signed in",
};

function People() {
  const [email, setEmail] = useState("");
  const [person, setPerson] = useState<Person | null>(null);
  const [overrides, setOverrides] = useState<Override[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const loadOverrides = () =>
    request<{ overrides: Override[] }>("GET", "/api/admin/overrides")
      .then((r) => setOverrides(r.overrides))
      .catch(() => setOverrides([]));
  useEffect(() => void loadOverrides(), []);

  const lookUp = async (who: string) => {
    setError("");
    setStatus("");
    setBusy(true);
    try {
      setPerson(
        await request<Person>(
          "GET",
          `/api/admin/people?email=${encodeURIComponent(who.trim())}`,
        ),
      );
    } catch (e) {
      setPerson(null);
      setError(
        e instanceof ApiError ? e.message : "Could not look up that person.",
      );
    } finally {
      setBusy(false);
    }
  };

  const setAccess = async (
    app: PersonApp,
    effect: "grant" | "block" | "default",
  ) => {
    if (!person) return;
    setError("");
    try {
      await request("PUT", "/api/admin/people/access", {
        email: person.email,
        app_id: app.id,
        effect,
      });
      setStatus(
        effect === "default"
          ? `${app.name}: ${person.email} now follows their company's setting.`
          : `${app.name}: ${person.email} is now ${effect === "grant" ? "allowed" : "blocked"}.`,
      );
      await Promise.all([lookUp(person.email), loadOverrides()]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save.");
    }
  };

  return (
    <div class="stack">
      <h2>People</h2>
      <p class="muted small">
        Look someone up by their work email to see which apps they can open.
        Allow or block one app for one person; “Company default” goes back to
        what their company gets.
      </p>
      <form
        class="row people-search"
        onSubmit={(e) => {
          e.preventDefault();
          lookUp(email);
        }}
      >
        <label class="field grow">
          Work email
          <input
            type="email"
            inputMode="email"
            autocomplete="off"
            placeholder="name@company.com"
            value={email}
            onInput={(e) => setEmail(e.currentTarget.value)}
          />
        </label>
        <button
          type="submit"
          class="btn btn-primary"
          disabled={busy || !email.trim()}
        >
          {busy ? "Looking up…" : "Look up"}
        </button>
      </form>
      <p class="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      {status && (
        <p class="alert alert-ok" aria-hidden="true">
          {status}
        </p>
      )}
      {error && (
        <p class="alert alert-error" role="alert">
          {error}
        </p>
      )}

      {person && (
        <section class="box stack" aria-labelledby="person-title">
          <h3 id="person-title">{person.account?.name || person.email}</h3>
          <p class="small muted">
            {person.email} · {person.company ?? "Company not on the list"}
            {person.account
              ? person.account.is_admin
                ? " · Admin"
                : person.account.status !== "active"
                  ? ` · Account ${person.account.status}`
                  : ""
              : " · No Feedback Hub account yet"}
          </p>
          {!person.account && (
            <p class="small">
              You can still set access now; it applies once they have an
              account.
            </p>
          )}
          <ul class="people-apps">
            {person.apps.map((a) => (
              <li key={a.id} class="people-app" data-app={a.name}>
                <AppIcon name={a.name} src={a.logo_url} size={36} />
                <div class="admin-info">
                  <strong>{a.name}</strong>
                  <span class={`small ${a.allowed ? "ok-text" : "warn-text"}`}>
                    {a.allowed ? "Can open" : "Cannot open"} ·{" "}
                    {REASONS[a.reason]}
                  </span>
                </div>
                <label class="field people-choice">
                  <SrOnly>Access to {a.name}</SrOnly>
                  <select
                    value={a.override ?? "default"}
                    onChange={(e) =>
                      setAccess(
                        a,
                        e.currentTarget.value as "grant" | "block" | "default",
                      )
                    }
                    disabled={person.account?.is_admin}
                  >
                    <option value="default">
                      Company default (
                      {a.default_allowed ? "can open" : "cannot open"})
                    </option>
                    <option value="grant">Allow</option>
                    <option value="block">Block</option>
                  </select>
                </label>
              </li>
            ))}
          </ul>
          {person.account?.is_admin && (
            <p class="small muted">
              Admins can open every app. Change admin rights in Feedback Hub.
            </p>
          )}
        </section>
      )}

      <section class="stack">
        <h3>Everyone with a personal setting</h3>
        {!overrides && <p class="muted small">Loading…</p>}
        {overrides && !overrides.length && (
          <p class="muted small">
            No one yet. Everyone follows their company’s setting.
          </p>
        )}
        {overrides && overrides.length > 0 && (
          <table class="overrides">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">App</th>
                <th scope="col">Setting</th>
                <th scope="col">Set by</th>
              </tr>
            </thead>
            <tbody>
              {overrides.map((o) => (
                <tr key={`${o.email}-${o.app_id}`}>
                  <td>
                    <button
                      type="button"
                      class="btn-link"
                      onClick={() => {
                        setEmail(o.email);
                        lookUp(o.email);
                      }}
                    >
                      {o.email}
                    </button>
                  </td>
                  <td>{o.app}</td>
                  <td>
                    <span
                      class={`tag ${o.effect === "grant" ? "tag-ok" : "tag-warn"}`}
                    >
                      {o.effect === "grant" ? "Allowed" : "Blocked"}
                    </span>
                  </td>
                  <td class="small muted">
                    {o.set_by} · {o.set_at.slice(0, 10)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function Admin({
  config,
  onAuthChange,
}: {
  config: Config;
  onAuthChange: () => void;
}) {
  const signOut = async () => {
    await request("POST", "/auth/logout").catch(() => undefined);
    onAuthChange();
  };
  const [tab, setTab] = useState<"apps" | "people">(
    location.hash === "#people" ? "people" : "apps",
  );
  useEffect(() => {
    const onHash = () =>
      setTab(location.hash === "#people" ? "people" : "apps");
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  // After signing in, go to the app directory (easiest place to open apps); admins reach this page via "Manage apps".
  if (!config.user)
    return (
      <SignInScreen
        mode="admin"
        feedbackUrl={config.feedback_url}
        onSignedIn={() => location.assign("/")}
      />
    );
  return (
    <div class="page page-admin">
      <div class="panel">
        <header class="hub-header">
          <h1>Manage Arsela App Hub</h1>
          <a class="btn" href="/">
            View directory
          </a>
        </header>
        <main>
          {!config.user.isAdmin && (
            <div class="stack">
              <p class="alert alert-error" role="alert">
                You are signed in as {config.user.email}, which does not have
                admin access to the App Hub. Feedback Hub admins can manage the
                directory.
              </p>
              <div class="row">
                <a class="btn" href="/">
                  Back to the directory
                </a>
                <button type="button" class="btn" onClick={signOut}>
                  Sign out
                </button>
              </div>
            </div>
          )}
          {config.user.isAdmin && (
            <>
              <nav class="admin-tabs" aria-label="Admin sections">
                <a
                  href="/admin"
                  aria-current={tab === "apps" ? "page" : undefined}
                >
                  Apps
                </a>
                <a
                  href="/admin#people"
                  aria-current={tab === "people" ? "page" : undefined}
                >
                  People and access
                </a>
              </nav>
              {tab === "apps" ? <AppList config={config} /> : <People />}
            </>
          )}
        </main>
      </div>
      {
        <footer class="hub-footer">
          <PoweredBy />
          <span class="small muted">Signed in as {config.user.email}</span>
          <span class="spacer" />
          <button type="button" class="btn-link small" onClick={signOut}>
            Sign out
          </button>
        </footer>
      }
    </div>
  );
}
