import { IconX } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { backend, errorText } from "../backend";
import { Button, Chip, IconButton, fieldBox, fieldCaption } from "../components/ui";
import { isMicrosoftAddress, isOnThisComputer, isProtonAddress, protonBridge } from "../lib/servers";
import { useStore } from "../store";
import type { Account, Provider, Security, ServerSettings } from "../types";

type Kind = "imap" | "google" | "microsoft" | "proton";

const ports: Record<"imap" | "smtp", Record<Security, number>> = {
  imap: { tls: 993, starttls: 143, none: 143 },
  smtp: { tls: 465, starttls: 587, none: 25 },
};

/** The usual server name for an address, such as imap.<domain>. */
export function guessHost(address: string, prefix = "imap"): string {
  const domain = address.trim().split("@")[1] ?? "";
  return domain ? `${prefix}.${domain.toLowerCase()}` : "";
}

interface Server {
  host: string;
  port: string;
  security: Security;
  /** The login this server was saved with; empty means the account's address. */
  username: string;
  /** True once the user has typed a host, so we stop guessing it. */
  edited: boolean;
}

/** Proton Mail Bridge's servers, marked as typed so the address does not replace them. */
const bridgeServer = (protocol: "imap" | "smtp"): Server => ({ ...protonBridge[protocol], port: String(protonBridge[protocol].port), username: "", edited: true });

/** The servers guessed from the address, as for a new IMAP account. */
const guessedServer = (protocol: "imap" | "smtp", address: string): Server => ({ host: guessHost(address, protocol), port: String(ports[protocol].tls), security: "tls", username: "", edited: false });

/** No outgoing server: an account that only receives keeps this empty, and saves it as none. */
const emptyServer = (protocol: "imap" | "smtp"): Server => ({ host: "", port: String(ports[protocol].tls), security: "tls", username: "", edited: true });

/** A saved account's own servers, marked as typed so the address does not replace them. */
const savedServer = (server: ServerSettings): Server => ({ host: server.host, port: String(server.port), security: server.security, username: server.username, edited: true });

/** The tab a saved account belongs on. */
function kindOfAccount(account: Account): Kind {
  if (account.kind === "outlook") return "microsoft";
  if (account.kind === "gmail") return "google";
  // Proton Mail Bridge runs on this computer; that is how its accounts were saved.
  if (isProtonAddress(account.address) && account.imap && isOnThisComputer(account.imap.host)) return "proton";
  return "imap";
}

interface Servers {
  incoming: Server;
  outgoing: Server;
}

function ServerRow({ id, title, optional, protocol, value, onChange }: { id: string; title: string; optional?: boolean; protocol: "imap" | "smtp"; value: Server; onChange: (s: Server) => void }) {
  return (
    <>
      <label className={`${fieldCaption} mt-3`} htmlFor={id}>
        {title}
        {optional && <span className="text-ink3"> (optional, needed to send mail)</span>}
      </label>
      <div className="grid grid-cols-[1fr_80px_150px] gap-2">
        <input id={id} value={value.host} placeholder={`${protocol}.company.com`} className={fieldBox} autoComplete="off" onChange={(e) => onChange({ ...value, host: e.target.value, edited: true })} />
        <input aria-label={`${title} port`} inputMode="numeric" value={value.port} onChange={(e) => onChange({ ...value, port: e.target.value })} className={fieldBox} />
        <select
          aria-label={`${title} encryption`}
          value={value.security}
          className={fieldBox}
          onChange={(e) => {
            const next = e.target.value as Security;
            // Follow the standard port unless the user typed their own.
            const port = Number(value.port) === ports[protocol][value.security] ? String(ports[protocol][next]) : value.port;
            onChange({ ...value, security: next, port });
          }}
        >
          <option value="tls">TLS</option>
          <option value="starttls">STARTTLS</option>
          <option value="none">None (not secure)</option>
        </select>
      </div>
    </>
  );
}

function toSettings(server: Server, username: string): ServerSettings {
  return { host: server.host.trim(), port: Number(server.port), security: server.security, username };
}

const validPort = (s: Server) => Number.isInteger(Number(s.port)) && Number(s.port) >= 1 && Number(s.port) <= 65535;

/**
 * What was typed, kept while OpenWren runs so that closing the dialog after a
 * failed attempt does not lose it. Kept in memory only, and forgotten once the account is added.
 */
let remembered: { kind: Kind; address: string; name: string; password: string; mail: Servers; bridge: Servers } | null = null;

let preferred: Kind | null = null;

/** Choose which tab the dialog opens on next time (used by the welcome screen). */
export function preferAccountKind(kind: Kind) {
  preferred = kind;
}

/** Add a Google, Outlook or IMAP account, or change one already added. */
export function AddAccount() {
  /** The account being changed; null when a new one is being added. */
  const editing = useStore((s) => s.editingAccount);
  const closeAccountForm = useStore((s) => s.closeAccountForm);
  const setDialog = useStore((s) => s.setDialog);
  const refresh = useStore((s) => s.refresh);
  // Browser sign-in needs a client ID: built into official packages, or the user's own from Settings.
  const [providers, setProviders] = useState<Provider[]>([]);
  useEffect(() => {
    void backend.signInProviders().then(setProviders, () => {});
  }, []);
  const hasGoogleClient = providers.includes("google");
  const hasMicrosoftClient = providers.includes("microsoft");
  const [kind, setKind] = useState<Kind>(() => {
    if (editing) return kindOfAccount(editing);
    const start = preferred ?? remembered?.kind ?? "imap";
    preferred = null;
    return start;
  });
  const [address, setAddress] = useState(editing?.address ?? remembered?.address ?? "");
  const [name, setName] = useState(editing?.displayName ?? remembered?.name ?? "");
  // An account being changed keeps its saved password unless a new one is typed.
  const [password, setPassword] = useState(!editing && remembered ? remembered.password : "");
  // The IMAP and Proton Mail tabs each keep their own servers, so visiting one never changes the other.
  const [mail, setMail] = useState<Servers>(() => {
    const first = { incoming: guessedServer("imap", ""), outgoing: guessedServer("smtp", "") };
    if (!editing) return remembered?.mail ?? first;
    return {
      incoming: editing.imap ? savedServer(editing.imap) : guessedServer("imap", editing.address),
      outgoing: editing.smtp ? savedServer(editing.smtp) : emptyServer("smtp"),
    };
  });
  const [bridge, setBridge] = useState<Servers>(() => {
    const usual = { incoming: bridgeServer("imap"), outgoing: bridgeServer("smtp") };
    if (!editing) return remembered?.bridge ?? usual;
    return { incoming: editing.imap ? savedServer(editing.imap) : usual.incoming, outgoing: editing.smtp ? savedServer(editing.smtp) : emptyServer("smtp") };
  });
  const { incoming, outgoing } = kind === "proton" ? bridge : mail;
  const setServers = kind === "proton" ? setBridge : setMail;
  const setIncoming = (incoming: Server) => setServers((s) => ({ ...s, incoming }));
  const setOutgoing = (outgoing: Server) => setServers((s) => ({ ...s, outgoing }));
  // An account being changed is not remembered: the form fills itself from it again.
  if (!editing) remembered = { kind, address, name, password, mail, bridge };
  // Gmail has two ways in. An app password works for everyone; Google sign-in needs the user's own client ID.
  const [googleWay, setGoogleWay] = useState<"password" | "oauth">(editing?.oauth && kind === "google" ? "oauth" : "password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Outlook has one way in: Microsoft accepts no password for mail.
  const oauth = kind === "microsoft" || (kind === "google" && googleWay === "oauth");
  // Gmail and Outlook have their own instructions in place of the password and server fields.
  const guided = kind === "google" || kind === "microsoft";

  // Changing an account goes back to Settings; adding one is done.
  const close = closeAccountForm;
  // An edit in flight has to finish first: reopening the form would send a second edit built on
  // the same account. Adding one can be abandoned — the browser sign-in may never come back.
  const dismiss = () => {
    if (busy && editing) return;
    close();
  };

  function changeKind(next: Kind) {
    setKind(next);
    setError("");
  }

  function changeAddress(value: string) {
    setAddress(value);
    // Only the IMAP tab's servers follow the address; Bridge's are on this computer whatever the address is.
    const follow = (s: Server, protocol: "imap" | "smtp") => (s.edited ? s : { ...s, host: guessHost(value, protocol) });
    setMail((s) => ({ incoming: follow(s.incoming, "imap"), outgoing: follow(s.outgoing, "smtp") }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const user = address.trim();
    if (!user.includes("@")) return setError("Enter a full email address.");
    // A server keeps the login it was saved with; one that was the account's address
    // follows it, so a corrected address still signs in as itself.
    const loginOf = (server: Server) => {
      const saved = server.username.trim();
      if (!saved) return user;
      // A login that was the account's address follows a corrected address; otherwise it is
      // written back as it was, capitals included.
      const addressChanged = !!editing && user.toLowerCase() !== editing.address.toLowerCase();
      const wasTheAddress = !!editing && saved.toLowerCase() === editing.address.toLowerCase();
      return addressChanged && wasTheAddress ? user : saved;
    };
    // An account being changed keeps its saved password when the field is left empty.
    if (kind === "google" && !oauth && !password.trim() && !editing) return setError("Paste the app password you created in your Google account.");
    if (!guided) {
      if (!password && !editing) return setError("Enter the password for this account.");
      if (!incoming.host.trim()) return setError("Enter the incoming mail server.");
      if (!validPort(incoming) || (outgoing.host.trim() && !validPort(outgoing))) return setError("Enter a port between 1 and 65535.");
    }
    setError("");
    setBusy(true);
    try {
      if (editing) {
        // A browser sign-in keeps the address and servers the provider gave it.
        await backend.updateAccount(editing.id, {
          address: user,
          displayName: name.trim(),
          rev: editing.rev,
          password: oauth ? "" : kind === "google" ? password.replace(/\s+/g, "") : password,
          imap: oauth ? null : toSettings(incoming, loginOf(incoming)),
          smtp: oauth || !outgoing.host.trim() ? null : toSettings(outgoing, loginOf(outgoing)),
        });
      } else if (oauth) {
        await backend.oauthSignIn(kind === "microsoft" ? "microsoft" : "google", user, name.trim());
      } else if (kind === "google") {
        // Google shows app passwords in groups of four with spaces; the servers want them without.
        const gmail = (host: string, port: number): ServerSettings => ({ host, port, security: "tls", username: user });
        await backend.addAccount({
          address: user,
          displayName: name.trim(),
          password: password.replace(/\s+/g, ""),
          imap: gmail("imap.gmail.com", 993),
          smtp: gmail("smtp.gmail.com", 465),
        });
      } else {
        await backend.addAccount({
          address: user,
          displayName: name.trim(),
          password,
          imap: toSettings(incoming, user),
          smtp: outgoing.host.trim() ? toSettings(outgoing, user) : null,
        });
      }
      remembered = null;
      await refresh();
      close();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const unencrypted = guided ? [] : [incoming, ...(outgoing.host.trim() ? [outgoing] : [])].filter((s) => s.security === "none");
  // Unencrypted is refused for anything but this computer; there, nothing crosses a network.
  const insecure = unencrypted.some((s) => !isOnThisComputer(s.host));
  const local = unencrypted.length > 0 && !insecure;
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && dismiss()}>
      <form
        onSubmit={(e) => void submit(e)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-account-title"
        className="max-h-full w-[460px] max-w-full overflow-y-auto rounded-[14px] border border-edge bg-card p-5 shadow-xl"
        onKeyDown={(e) => e.key === "Escape" && dismiss()}
      >
        <div className="mb-3 flex items-center">
          <h2 id="add-account-title" className="text-lg font-semibold">
            {editing ? "Edit account" : "Add account"}
          </h2>
          <IconButton label="Close" className="ml-auto" onClick={dismiss}>
            <IconX size={20} />
          </IconButton>
        </div>

        {/* A saved account keeps the kind it was added with: another kind is another account. */}
        <div className="mb-3 flex gap-2" role="radiogroup" aria-label="Account type" aria-disabled={!!editing}>
          <Chip on={kind === "google"} disabled={!!editing} className={editing ? "cursor-default" : undefined} onClick={() => changeKind("google")}>
            Google
          </Chip>
          <Chip on={kind === "microsoft"} disabled={!!editing} className={editing ? "cursor-default" : undefined} onClick={() => changeKind("microsoft")}>
            Outlook
          </Chip>
          <Chip on={kind === "proton"} disabled={!!editing} className={editing ? "cursor-default" : undefined} onClick={() => changeKind("proton")}>
            Proton Mail
          </Chip>
          <Chip on={kind === "imap"} disabled={!!editing} className={editing ? "cursor-default" : undefined} onClick={() => changeKind("imap")}>
            IMAP
          </Chip>
        </div>
        {editing && <p className="-mt-1 mb-3 text-xs text-ink3">The kind and the way it signs in stay as they are: another kind is another account.</p>}

        <label className={fieldCaption} htmlFor="aa-address">
          Email address
        </label>
        <input
          id="aa-address"
          type="email"
          autoFocus={!editing?.oauth}
          autoComplete="off"
          value={address}
          placeholder="name@company.com"
          disabled={!!editing?.oauth}
          className={fieldBox + (editing?.oauth ? " bg-canvas text-ink2" : "")}
          onChange={(e) => changeAddress(e.target.value)}
        />
        {editing?.oauth && <p className="mt-1 text-xs text-ink3">This is the address you signed in with. To use another, remove the account and add it again.</p>}

        <div className={`mt-3 grid gap-3 ${guided ? "" : "grid-cols-2"}`}>
          {/* Gmail's password field sits below its instructions instead. Outlook has none. */}
          <div>
            <label className={fieldCaption} htmlFor="aa-name">
              Your name <span className="text-ink3">(optional)</span>
            </label>
            <input id="aa-name" value={name} onChange={(e) => setName(e.target.value)} className={fieldBox} autoComplete="off" />
          </div>
          {!guided && (
            <div>
              <label className={fieldCaption} htmlFor="aa-password">
                {kind === "proton" ? "Bridge password" : "Password"}
              </label>
              <input
                id="aa-password"
                type="password"
                value={password}
                placeholder={editing ? "Leave empty to keep it" : undefined}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldBox}
                autoComplete="off"
              />
            </div>
          )}
        </div>

        {kind === "google" && !oauth && (
          <>
            <div className="mt-3 rounded-[10px] bg-canvas px-3.5 py-3 text-[13px] text-ink2">
              <div className="mb-1.5 text-ink">Gmail needs an app password</div>
              <ol className="list-decimal space-y-1 pl-5">
                <li>Turn on 2-step verification in your Google account, if it is not on yet.</li>
                <li>
                  Create an app password named "OpenWren".{" "}
                  <button type="button" className="text-brand underline" onClick={() => void backend.openLink("https://myaccount.google.com/apppasswords")}>
                    Open Google's app passwords page
                  </button>
                </li>
                <li>Paste the 16 letters below. Your normal Google password does not work here.</li>
              </ol>
            </div>
            <label className={`${fieldCaption} mt-3`} htmlFor="aa-app-password">
              App password
            </label>
            <input
              id="aa-app-password"
              type="password"
              value={password}
              placeholder={editing ? "Leave empty to keep the saved app password" : "abcd efgh ijkl mnop"}
              onChange={(e) => setPassword(e.target.value)}
              className={fieldBox}
              autoComplete="off"
            />
            <p className="mt-2 text-xs text-ink3">
              It is stored in your system's password store. You can remove it at any time in your Google account.
              {!editing && (
                <>
                  {" "}
                  <button type="button" className="underline hover:text-ink" onClick={() => (setGoogleWay("oauth"), setError(""))}>
                    Advanced: sign in with Google instead
                  </button>
                </>
              )}
            </p>
          </>
        )}
        {kind === "microsoft" && (
          <p className="mt-3 text-[13px] text-ink2">
            {editing
              ? "This account signs in with Microsoft in your browser, so its address and servers stay as they are. You can change the name shown with it."
              : "Your browser opens so you can sign in with Microsoft. OpenWren never sees your password. For Outlook.com, Hotmail, Live and Microsoft 365 addresses."}
            {!editing && !hasMicrosoftClient && (
              <>
                {" "}
                This copy of OpenWren needs a Microsoft client ID, entered first in{" "}
                <button type="button" className="text-brand underline" onClick={() => setDialog("settings", "accounts")}>
                  Settings
                </button>
                .
              </>
            )}
          </p>
        )}
        {kind === "google" && oauth && editing && (
          <p className="mt-3 text-[13px] text-ink2">This account signs in with Google in your browser, so its address and servers stay as they are. You can change the name shown with it.</p>
        )}
        {kind === "google" && oauth && !editing && (
          <p className="mt-3 text-[13px] text-ink2">
            Your browser opens so you can sign in with Google. OpenWren never sees your password.
            {!hasGoogleClient && " This way needs your own Google client ID, entered first in "}
            {!hasGoogleClient && (
              <button type="button" className="text-brand underline" onClick={() => setDialog("settings", "accounts")}>
                Settings
              </button>
            )}
            {!hasGoogleClient && "."}{" "}
            <button type="button" className="text-brand underline" onClick={() => (setGoogleWay("password"), setError(""))}>
              Use an app password instead
            </button>
          </p>
        )}
        {kind === "imap" && !editing && isProtonAddress(address) && (
          <p className="mt-2 text-xs text-ink2">
            Proton Mail is reached through Proton Mail Bridge.{" "}
            <button type="button" className="text-brand underline" onClick={() => changeKind("proton")}>
              Set it up with Bridge
            </button>
          </p>
        )}
        {kind === "imap" && !editing && isMicrosoftAddress(address) && (
          <p className="mt-2 text-xs text-ink2">
            Microsoft accepts no password here, only its own sign-in.{" "}
            <button type="button" className="text-brand underline" onClick={() => changeKind("microsoft")}>
              Sign in with Microsoft
            </button>
          </p>
        )}
        {kind === "proton" && (
          <div className="mt-3 rounded-[10px] bg-canvas px-3.5 py-3 text-[13px] text-ink2">
            <div className="mb-1.5 text-ink">Proton Mail needs Proton Mail Bridge</div>
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Install Bridge, start it and sign in to your Proton account.{" "}
                <button type="button" className="text-brand underline" onClick={() => void backend.openLink("https://proton.me/mail/bridge")}>
                  Get Proton Mail Bridge
                </button>
              </li>
              <li>Copy the password Bridge shows for this address. Your Proton password does not work here.</li>
              <li>The servers below are Bridge's defaults. If you changed the ports in Bridge, change them here too.</li>
            </ol>
          </div>
        )}
        {!guided && (
          <>
            <ServerRow id="aa-in" title="Incoming server (IMAP)" protocol="imap" value={incoming} onChange={setIncoming} />
            <ServerRow id="aa-out" title="Outgoing server (SMTP)" optional protocol="smtp" value={outgoing} onChange={setOutgoing} />
            {insecure && <p className="mt-2 text-xs text-danger">Without encryption your password and mail travel unprotected. OpenWren allows this only for a server on your own computer.</p>}
            {local && <p className="mt-2 text-xs text-ink3">Not encrypted, but the connection stays on this computer.</p>}
            <p className="mt-3 text-xs text-ink3">
              The password is stored in your system's password store, not in OpenWren's files.
            </p>
          </>
        )}

        {error && (
          <p className="selectable mt-3 rounded-[10px] bg-canvas px-3 py-2 text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={dismiss} disabled={busy && !!editing}>
            Cancel
          </Button>
          <Button variant="primary" type="submit">
            {busy
              ? editing
                ? "Saving…"
                : oauth
                  ? "Waiting for the browser…"
                  : "Checking…"
              : editing
                ? "Save changes"
                : kind === "microsoft"
                  ? "Sign in with Microsoft"
                  : oauth
                    ? "Sign in with Google"
                    : "Add account"}
          </Button>
        </div>
      </form>
    </div>
  );
}
