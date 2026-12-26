import { IconX } from "@tabler/icons-react";
import { useState } from "react";
import { backend, errorText } from "../backend";
import { Button, IconButton, fieldBox, fieldCaption } from "../components/ui";
import { useStore } from "../store";
import { useBack } from "../lib/back";
import type { Account, ServerSettings } from "../types";
import { type Server, ServerRow, toSettings, validPort } from "./AddAccount";

const filled = (server: ServerSettings | undefined, port: number): Server => ({ host: server?.host ?? "", port: String(server?.port ?? port), security: server?.security ?? "tls", edited: true });

/**
 * Change an account already added: its name and, unless it signs in in the browser, its
 * password, ports and outgoing server. The address and the incoming server are the mailbox
 * itself, so they are shown but not changed.
 */
export function EditAccount({ account }: { account: Account }) {
  const editAccount = useStore((s) => s.editAccount);
  const refresh = useStore((s) => s.refresh);
  const [name, setName] = useState(account.displayName);
  const [password, setPassword] = useState("");
  const [incoming, setIncoming] = useState(() => filled(account.imap, 993));
  const [outgoing, setOutgoing] = useState(() => filled(account.smtp, 465));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A browser sign-in keeps the servers and the token its provider gave it.
  const servers = !account.oauth && account.imap;
  const login = account.imap?.username ?? account.address;

  // A save in flight finishes first, so the form cannot be reopened on the account it is changing.
  const close = () => !busy && editAccount(null);
  useBack(true, close);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const sends = outgoing.host.trim() !== "";
    if (servers && (!validPort(incoming) || (sends && !validPort(outgoing)))) return setError("Enter a port between 1 and 65535.");
    setError("");
    setBusy(true);
    try {
      await backend.updateAccount(account.id, {
        displayName: name.trim(),
        // Google shows app passwords in groups of four with spaces; the servers want them without.
        password: account.kind === "gmail" ? password.replace(/\s+/g, "") : password,
        imap: servers ? toSettings(incoming, login) : null,
        smtp: servers && sends ? toSettings(outgoing, account.smtp?.username ?? login) : null,
      });
      await refresh();
      editAccount(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        onSubmit={(e) => void submit(e)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-account-title"
        className="max-h-full w-[460px] max-w-full overflow-y-auto rounded-[14px] border border-edge bg-card p-5 shadow-xl"
        onKeyDown={(e) => e.key === "Escape" && close()}
      >
        <div className="mb-3 flex items-center">
          <h2 id="edit-account-title" className="text-lg font-semibold">
            Edit account
          </h2>
          <IconButton label="Close" className="ml-auto" onClick={close}>
            <IconX size={20} />
          </IconButton>
        </div>
        <p className="selectable mb-3 text-[13px] text-ink2">{account.address}</p>

        <div className={`grid gap-3 ${servers ? "grid-cols-2" : ""}`}>
          <div>
            <label className={fieldCaption} htmlFor="ea-name">
              Your name <span className="text-ink3">(optional)</span>
            </label>
            <input id="ea-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} className={fieldBox} autoComplete="off" />
          </div>
          {servers && (
            <div>
              <label className={fieldCaption} htmlFor="ea-password">
                {account.kind === "gmail" ? "App password" : "Password"}
              </label>
              <input id="ea-password" type="password" value={password} placeholder="Leave empty to keep it" onChange={(e) => setPassword(e.target.value)} className={fieldBox} autoComplete="off" />
            </div>
          )}
        </div>
        {servers && (
          <>
            <ServerRow id="ea-in" title="Incoming server (IMAP)" lockHost protocol="imap" value={incoming} onChange={setIncoming} />
            <ServerRow id="ea-out" title="Outgoing server (SMTP)" optional protocol="smtp" value={outgoing} onChange={setOutgoing} />
          </>
        )}
        <p className="mt-3 text-xs text-ink3">
          {servers
            ? "The address and the incoming server are the mailbox itself. To use another, remove the account and add it again."
            : "This account signs in in your browser, so its address and servers stay as they are."}
        </p>

        {error && (
          <p className="selectable mt-3 rounded-[10px] bg-canvas px-3 py-2 text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit">
            {busy ? "Checking…" : "Save changes"}
          </Button>
        </div>
      </form>
    </div>
  );
}
