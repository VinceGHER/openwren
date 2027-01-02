import {
  IconSparkles,
  IconArrowUpCircle,
  IconAlertCircle,
  IconArchive,
  IconCircleCheck,
  IconDots,
  IconFolder,
  IconInbox,
  IconMailOff,
  IconMailOpened,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconSend,
  IconSettings,
  IconStar,
  IconTrash,
} from "@tabler/icons-react";
import { createContext, useContext, useEffect, useState } from "react";
import logo from "../../src-tauri/icons/128x128.png";
import { backend } from "../backend";
import { Button, ContextMenu } from "../components/ui";
import { trialDaysLeft } from "../lib/ai";
import { ALL_INBOXES, allInboxes, useStore } from "../store";
import { planPrice } from "./ai/plans";
import { DRAG_TYPE } from "./MessageList";
import { SELLS_PLANS, isAndroid } from "../lib/device";
import { useBack } from "../lib/back";
import type { Folder, FolderRole, Progress } from "../types";

const icons: Record<FolderRole, typeof IconInbox> = {
  inbox: IconInbox,
  drafts: IconPencil,
  sent: IconSend,
  trash: IconTrash,
  junk: IconMailOff,
  archive: IconArchive,
  custom: IconFolder,
};

/** One folder. `label` replaces its name where that alone would be unclear (the pinned ones at the top). */
/** Called when something in the pane was chosen, so a pane shown as a drawer can close. */
const Chosen = createContext<() => void>(() => {});

function FolderRow({ folder, label, pinned }: { folder: Folder; label?: string; pinned?: boolean }) {
  const selected = useStore((s) => s.folderId === folder.id && !s.query.trim());
  const selectFolder = useStore((s) => s.selectFolder);
  const chosen = useContext(Chosen);
  const moveMessages = useStore((s) => s.moveMessages);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const markFolderRead = useStore((s) => s.markFolderRead);
  const showToast = useStore((s) => s.showToast);
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // "All inboxes" is not a real folder: nothing can be moved into it or starred.
  const real = folder.id !== ALL_INBOXES;
  // A favourite shown at the top wears a star, so it is not mistaken for the folder in its account.
  const Icon = pinned && real ? IconStar : icons[folder.role];
  const starLabel = folder.favorite ? "Remove from Favorites" : "Add to Favorites";
  return (
    <>
      <button
        type="button"
        onClick={() => (selectFolder(folder.id), chosen())}
        aria-current={selected}
        title={label ?? folder.name}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        // Messages dragged from the list can be dropped here to move them.
        onDragOver={(e) => {
          if (!real || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const { ids, accountId } = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as { ids: number[]; accountId: number };
          if (accountId !== folder.accountId) showToast("Messages can only be moved within their own account.");
          else void moveMessages(ids, { folderId: folder.id });
        }}
        className={`flex w-full flex-none items-center gap-2.5 rounded-lg px-2.5 py-1.5 touch:py-3 text-left ${over ? "bg-soft text-ink" : selected ? "bg-sel text-ink" : "text-ink2 hover:bg-hover"}`}
      >
        <Icon size={18} stroke={1.6} className="flex-none" />
        <span className="truncate">{label ?? folder.name}</span>
        {folder.unread > 0 && <span className="ml-auto pl-1 text-xs text-ink3">{folder.unread}</span>}
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[
            { label: "Mark all as read", icon: <IconMailOpened size={16} />, onSelect: () => void markFolderRead(folder) },
            ...(real ? [{ label: starLabel, icon: <IconStar size={16} />, onSelect: () => void toggleFavorite(folder) }] : []),
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/** An account: its address as a quiet label, its standard folders, and the rest behind "More" or, if Settings, Mail says so, always listed. */
function AccountFolders({ address, folders }: { address: string; folders: Folder[] }) {
  const selectedId = useStore((s) => s.folderId);
  const main = folders.filter((f) => f.role !== "custom");
  const extra = folders.filter((f) => f.role === "custom");
  // Open when the folder being shown is one of the extra ones, so the selection is never hidden.
  const [open, setOpen] = useState(false);
  const showAll = useStore((s) => s.settings.custom_folders === "show");
  const shown = showAll || open || extra.some((f) => f.id === selectedId);
  return (
    <section className="flex flex-none flex-col gap-px">
      <p className="truncate px-2.5 pt-5 pb-1.5 text-xs text-ink3" title={address}>
        {address}
      </p>
      {main.map((f) => (
        <FolderRow key={f.id} folder={f} />
      ))}
      {extra.length > 0 && !showAll && (
        <button type="button" onClick={() => setOpen(!shown)} aria-expanded={shown} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] touch:py-3 text-left text-ink2 hover:bg-hover">
          <IconDots size={18} stroke={1.6} className="flex-none" />
          {shown ? "Less" : "More"}
        </button>
      )}
      {shown && extra.map((f) => <FolderRow key={f.id} folder={f} />)}
    </section>
  );
}

/** One line describing what sync is doing for an account. */
export function statusText(p: Progress | undefined): string {
  if (!p) return "";
  switch (p.phase) {
    case "folders":
      return "Checking folders…";
    case "headers":
      return `Syncing ${p.message}: ${p.done.toLocaleString()} of ${p.total.toLocaleString()}`;
    case "checked":
      return "Checking senders…";
    case "bodies":
      return `Downloading mail text: ${p.done.toLocaleString()} of ${p.total.toLocaleString()}`;
    case "idle":
      return "Up to date";
    case "error":
      return p.message;
  }
}

/** Shown above the sync line when a newer version exists. Opens Settings, About. */
function UpdateNotice() {
  const update = useStore((s) => s.update);
  const setDialog = useStore((s) => s.setDialog);
  const chosen = useContext(Chosen);
  if (!update) return null;
  return (
    <button
      type="button"
      onClick={() => (setDialog("settings", "about"), chosen())}
      title={`OpenWren ${update.version} is available`}
      className="mt-1 flex w-full flex-none items-center gap-2 rounded-lg bg-brand/10 px-2.5 py-2 text-left text-xs font-medium text-brand hover:bg-brand/15"
    >
      <IconArrowUpCircle size={16} stroke={1.8} className="flex-none" />
      <span className="truncate">Update available: {update.version}</span>
    </button>
  );
}

/**
 * Shown the day before an OpenWren AI trial turns into a paid subscription, so the first payment
 * is no surprise. Opens Settings, AI, where "Manage billing" cancels; once opened it stays away.
 */
function TrialNotice() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const setDialog = useStore((s) => s.setDialog);
  const chosen = useContext(Chosen);
  const [ends, setEnds] = useState<string | null>(null);
  /** What the first payment will be, such as "$99 a year". */
  const [price, setPrice] = useState("");
  const watching = settings.ai_consent === "yes" && settings.ai_provider === "openwren" && !!settings.ai_account;
  useEffect(() => {
    if (!watching) return setEnds(null);
    const ask = () =>
      void backend
        .aiAccount()
        .then((account) => {
          setEnds(account?.paid ? (account.trialEnds ?? null) : null);
          setPrice(SELLS_PLANS && account?.plan && account.period ? planPrice(account.plan, account.period) : "");
        })
        .catch(() => {});
    ask();
    const timer = setInterval(ask, 6 * 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [watching]);
  if (!ends || trialDaysLeft(ends, new Date()) !== 1 || settings.ai_trial_notice === ends) return null;
  return (
    <button
      type="button"
      onClick={() => (void setSetting("ai_trial_notice", ends), setDialog("settings", "ai"), chosen())}
      title={`Your OpenWren AI trial ends within a day. Then your plan is charged.${SELLS_PLANS ? " Cancel before then, under Manage billing, and nothing is charged." : ""}`}
      className="mt-1 flex w-full flex-none items-start gap-2 rounded-lg bg-brand/10 px-2.5 py-2 text-left text-xs font-medium text-brand hover:bg-brand/15"
    >
      <IconSparkles size={16} stroke={1.8} className="mt-px flex-none" />
      <span>AI trial ends tomorrow, then {price || "it is charged"}</span>
    </button>
  );
}

/** The line at the bottom of the sidebar: what sync is doing. Clicking it shows every account's state. */
function SyncStatus() {
  const syncNow = useStore((s) => s.syncNow);
  const setDialog = useStore((s) => s.setDialog);
  const accounts = useStore((s) => s.accounts);
  const progress = useStore((s) => s.progress);
  const retryAccount = useStore((s) => s.retryAccount);
  // Where the line is on screen while the list of accounts is open above it.
  const [open, setOpen] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);
  useBack(open !== null, () => setOpen(null));
  const all = accounts.flatMap((a) => (progress[a.id] ? [progress[a.id]] : []));
  const failed = all.find((p) => p.phase === "error");
  const busy = all.find((p) => p.phase !== "idle" && p.phase !== "error");
  const text = failed ? statusText(failed) : busy ? statusText(busy) : "Up to date";
  const Icon = failed ? IconAlertCircle : busy ? IconRefresh : IconCircleCheck;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setOpen({ left: box.left, bottom: window.innerHeight - box.top + 4 });
        }}
        title={`${text}. ${isAndroid ? "Tap" : "Click"} to see each account.`}
        className={`flex w-full flex-none items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-hover mt-1 ${failed ? "text-danger" : "text-ink3"}`}
      >
        <Icon size={16} stroke={1.6} className={`flex-none ${busy && !failed ? "animate-spin" : ""}`} />
        <span className="truncate" role="status">
          {text}
        </span>
      </button>
      {open && (
        <div className="popup-layer fixed inset-0 z-30" onMouseDown={() => setOpen(null)}>
          <div
            role="dialog"
            aria-label="Sync status"
            className="fixed z-30 w-[340px] max-w-[calc(100vw-16px)] rounded-[10px] border border-edge bg-card p-3 shadow-lg"
            style={open}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="mb-2 font-semibold text-ink">Sync status</div>
            {accounts.length === 0 && <p className="text-[13px] text-ink2">No accounts yet.</p>}
            {accounts.map((a) => {
              const p = progress[a.id];
              const bad = p?.phase === "error";
              const Mark = bad ? IconAlertCircle : !p || p.phase === "idle" ? IconCircleCheck : IconRefresh;
              return (
                <div key={a.id} className="mb-2 flex gap-2">
                  <Mark size={16} stroke={1.6} className={`mt-0.5 flex-none ${bad ? "text-danger" : "text-ink3"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="selectable truncate text-[13px] text-ink">{a.address}</div>
                    <div className={`selectable text-xs break-words ${bad ? "text-danger" : "text-ink2"}`}>{statusText(p) || "Waiting…"}</div>
                    {bad && (
                      <Button className="mt-1.5 h-7" onClick={() => void retryAccount(a.id)}>
                        Try again
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="mt-3 flex gap-2">
              <Button className="h-8" onClick={syncNow}>
                Sync now
              </Button>
              {failed && (
                <Button
                  className="h-8"
                  onClick={() => {
                    setOpen(null);
                    setDialog("settings", "accounts");
                  }}
                >
                  Account settings
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** In the header beside Settings: checks every account for new mail now. Turns while a check runs. */
function RefreshButton() {
  const syncNow = useStore((s) => s.syncNow);
  const busy = useStore((s) => Object.values(s.progress).some((p) => p.phase !== "idle" && p.phase !== "error"));
  return (
    <button type="button" aria-label="Check for new mail" title="Check for new mail (F9)" onClick={syncNow} className="rounded-lg p-1 touch:p-2.5 text-ink3 hover:bg-hover hover:text-ink">
      <IconRefresh size={18} stroke={1.6} className={busy ? "animate-spin [animation-direction:reverse]" : ""} />
    </button>
  );
}

export function FolderPane({ width, onChoose = () => {} }: { width: number; onChoose?: () => void }) {
  const compose = useStore((s) => s.compose);
  const accounts = useStore((s) => s.accounts);
  const folders = useStore((s) => s.folders);
  const setDialog = useStore((s) => s.setDialog);
  const favorites = folders.filter((f) => f.favorite && f.role !== "inbox");
  // With several accounts, a folder name alone does not say whose it is.
  const owner = (f: Folder) => (accounts.length > 1 ? `${f.name} · ${accounts.find((a) => a.id === f.accountId)?.address ?? ""}` : undefined);
  return (
    <Chosen.Provider value={onChoose}>
    <nav className="flex flex-none flex-col bg-card px-2.5 pt-3.5 pb-2" style={{ width }} aria-label="Folders">
      {/* The name is never cut short: the two buttons are kept tight so it fits beside them at the pane's usual width. */}
      <div className="mb-3 flex flex-none items-center gap-1.5 pl-1.5">
        <img src={logo} alt="" className="size-[22px] flex-none" />
        <span className="flex-none text-base text-ink">OpenWren</span>
        <div className="ml-auto flex min-w-0 flex-none items-center">
          <RefreshButton />
          <button type="button" aria-label="Settings" title="Settings" onClick={() => (setDialog("settings"), onChoose())} className="rounded-lg p-1 touch:p-2.5 text-ink3 hover:bg-hover hover:text-ink">
            <IconSettings size={18} stroke={1.6} />
          </button>
        </div>
      </div>
      <button type="button" onClick={() => (compose(), onChoose())} className="mb-3 flex h-10 w-full flex-none items-center justify-center gap-2 rounded-[10px] bg-soft text-brand hover:brightness-[0.97]">
        <IconPencil size={18} stroke={1.6} />
        New mail
      </button>
      {/* Only the folders scroll: the header above and the sync line below stay in place. */}
      <div className="-mx-2.5 flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2.5">
      {accounts.length > 0 && <FolderRow folder={allInboxes(folders)} />}
      {favorites.map((f) => (
        <FolderRow key={`fav-${f.id}`} folder={f} label={owner(f)} pinned />
      ))}
      {accounts.map((a) => (
        <AccountFolders key={a.id} address={a.address} folders={folders.filter((f) => f.accountId === a.id)} />
      ))}
      {accounts.length === 0 && (
        <button type="button" onClick={() => (setDialog("add-account"), onChoose())} className="mt-2 flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-brand hover:bg-hover">
          <IconPlus size={18} stroke={1.6} />
          Add account
        </button>
      )}
      </div>
      <UpdateNotice />
      <TrialNotice />
      <SyncStatus />
    </nav>
    </Chosen.Provider>
  );
}
