import { AlertTriangle, Check, Download, Info, Upload } from "./icons";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  BACKUP_SECTIONS,
  backupKeyCount,
  backupSectionDescription,
  backupSectionLabel,
  backupSectionNote,
  backupSections,
  downloadBackup,
  parseBackup,
  pickBackupFile,
  USUAL_SECTIONS,
  type Backup,
  type BackupPerson,
  type BackupSectionKey,
  type BackupValidationError,
  type SavedBackup,
} from "@/lib/backup";
import { restoreBackup } from "@/lib/backup-finish";
import { backupMissing } from "@/lib/backup-missing";
import { personName, useWhoseBackup } from "@/lib/backup-whose";
import {
  keepRestoreNote,
  readRestoreNote,
  restoreLines,
  type RestorePart,
} from "@/lib/restore-missing";
import { useT } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import { useRestoredPins } from "@/lib/use-restored-pins";
import { fmtBytes } from "@/views/downloads/downloads-format";
import { BackupRestored } from "./backup-restored";
import { ROW_DESC, SettingRow, SettingsModal } from "./kit";
import { SButton } from "./ui";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type BackupRowError =
  | BackupValidationError
  | "Could not build the backup file."
  | "Could not read that file.";

/** Not for a child, wherever this stands: what is restored could change what a grown-up decided. */
export function BackupRow() {
  return useActiveKid() ? null : <Backups />;
}

function Backups() {
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const [exported, setExported] = useState(false);
  const [saved, setSaved] = useState<SavedBackup | null>(null);
  const [error, setError] = useState<BackupRowError | null>(null);
  const [pending, setPending] = useState<Backup | null>(null);
  const [applying, setApplying] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [restoreError, setRestoreError] = useState(false);
  /** Restored. What of it could not be put back. */
  const [restored, setRestored] = useState<RestorePart[] | null>(null);
  const pins = useRestoredPins(() => window.location.reload());
  const [note] = useState(readRestoreNote);
  // Said once.
  useEffect(() => keepRestoreNote([]), []);

  useEffect(() => {
    if (!exported) return;
    const timer = window.setTimeout(() => setExported(false), 1600);
    return () => window.clearTimeout(timer);
  }, [exported]);

  const doExport = async (selected: BackupSectionKey[]) => {
    setError(null);
    setPickerOpen(false);
    setSaved(null);
    setExported(false);
    try {
      const file = await downloadBackup(selected);
      if (file) {
        setSaved(file);
        setExported(true);
      }
    } catch {
      setError("Could not build the backup file.");
    }
  };

  const applyBackupText = (text: string) => {
    const res = parseBackup(text);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPending(res.backup);
    setRestoreError(false);
  };

  const startRestore = () => {
    setError(null);
    if (!IS_TAURI) {
      fileRef.current?.click();
      return;
    }
    void pickBackupFile()
      .then((text) => {
        if (text !== null) applyBackupText(text);
      })
      .catch(() => setError("Could not read that file."));
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      applyBackupText(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => setError("Could not read that file.");
    reader.readAsText(file);
  };

  const confirmRestore = (backup: Backup) => {
    setApplying(true);
    setRestoreError(false);
    void restoreBackup(backup)
      .then((left) => {
        if (!pins.begin() && left.length === 0) return window.location.reload();
        setPending(null);
        setRestored(left);
      })
      .catch(() => {
        setApplying(false);
        setRestoreError(true);
      });
  };

  const missing = saved ? backupMissing(saved.backup, t) : "";

  return (
    <>
      <SettingRow
        icon={<Download size={20} strokeWidth={2.1} className="text-ink-muted" />}
        label={t("Export your setup")}
        desc={t(
          "Choose which parts of your setup to save in one backup file. Your Stremio sign-in is excluded.",
        )}
      >
        <SButton variant="primary" onClick={() => setPickerOpen(true)}>
          {exported ? (
            <Check size={16} strokeWidth={2.6} />
          ) : (
            <Download size={16} strokeWidth={2.4} />
          )}
          {exported ? t("Saved") : t("Export")}
        </SButton>
      </SettingRow>

      {saved && (
        <p role="status" className={`max-w-[70ch] ${ROW_DESC}`}>
          {t("Saved, {size}.", { size: fmtBytes(saved.bytes) })}
          {missing && ` ${missing}`}
        </p>
      )}

      <SettingRow
        icon={<Upload size={20} strokeWidth={2.1} className="text-ink-muted" />}
        label={t("Restore from a backup")}
        desc={t(
          "Choose a Pier backup and review what it contains before restoring. Your Stremio sign-in stays on this device.",
        )}
      >
        <SButton onClick={startRestore}>
          <Upload size={16} strokeWidth={2.4} />
          {t("Restore")}
        </SButton>
      </SettingRow>

      {restoreLines(note, t).map((line) => (
        <p key={line} role="status" className={`max-w-[70ch] ${ROW_DESC}`}>
          {line}
        </p>
      ))}

      {error && (
        <p role="alert" className="max-w-[70ch] text-[15.5px] leading-[22px] text-danger">
          {t(error)}
        </p>
      )}

      <input
        ref={fileRef}
        type="file"
        accept=".harbx,application/json,.json"
        onChange={onFile}
        className="hidden"
      />

      {pickerOpen && <ExportPicker onExport={doExport} onCancel={() => setPickerOpen(false)} />}

      {restored && <BackupRestored missing={restored} pins={pins} />}

      {pending && (
        <RestoreConfirm
          backup={pending}
          applying={applying}
          error={restoreError}
          onConfirm={confirmRestore}
          onCancel={() => setPending(null)}
        />
      )}
    </>
  );
}

function ExportPicker({
  onExport,
  onCancel,
}: {
  onExport: (selected: BackupSectionKey[]) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [selected, setSelected] = useState<Set<BackupSectionKey>>(() => new Set(USUAL_SECTIONS));

  const allSelected = selected.size === BACKUP_SECTIONS.length;
  const toggle = (key: BackupSectionKey) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(BACKUP_SECTIONS.map((s) => s.key)));
  };

  return (
    <SettingsModal
      open
      onClose={onCancel}
      title={t("What should the backup include?")}
      width={800}
      sub={t("Choose the sections to save in one file. Your Stremio sign-in is excluded.")}
      actions={
        <>
          <SButton onClick={onCancel}>{t("Cancel")}</SButton>
          <SButton
            variant="primary"
            disabled={selected.size === 0}
            onClick={() => onExport([...selected])}
          >
            <Download size={16} strokeWidth={2.4} />
            {t("Export {n} sections", { n: selected.size })}
          </SButton>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={toggleAll}
          className="flex h-11 items-center gap-2 rounded-[8px] px-3 text-[15.5px] font-semibold leading-[22px] text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
        >
          <Check
            size={17}
            strokeWidth={2.6}
            className={allSelected ? "text-accent" : "text-ink-subtle"}
          />
          {allSelected ? t("Deselect all") : t("Select all")}
        </button>
        <span className="text-[15.5px] leading-[22px] tabular-nums text-ink-subtle">
          {t("{n} of {total} chosen", { n: selected.size, total: BACKUP_SECTIONS.length })}
        </span>
      </div>

      {BACKUP_SECTIONS.some((section) => section.warning && selected.has(section.key)) && (
        <p className={`flex items-start gap-2.5 ${ROW_DESC}`}>
          <AlertTriangle
            size={16}
            strokeWidth={2.4}
            aria-hidden
            className="mt-[3px] shrink-0 text-danger"
          />
          {t("The marked part holds your sign-ins, passwords or keys. Keep the file to yourself.")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {BACKUP_SECTIONS.map((section) => {
          const on = selected.has(section.key);
          const note = backupSectionNote(section.key);
          return (
            <label
              key={section.key}
              className={`flex min-h-[44px] cursor-pointer flex-col gap-1 rounded-[10px] border px-3.5 py-3 transition-colors ${
                on ? "border-edge bg-elevated" : "border-edge-soft hover:border-edge"
              } ${section.warning ? "sm:col-span-2" : ""}`}
            >
              <span className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(section.key)}
                  className="mt-[5px] h-4 w-4 shrink-0 accent-ink"
                />
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-[16.5px] font-medium leading-[24px] text-ink">
                    {t(backupSectionLabel(section.key))}
                  </span>
                  {section.warning && (
                    <AlertTriangle
                      size={16}
                      strokeWidth={2.4}
                      className="shrink-0 text-danger"
                      aria-label={t("contains login credentials")}
                    />
                  )}
                </span>
              </span>
              <span className={`ps-[26px] ${ROW_DESC}`}>
                {t(backupSectionDescription(section.key))}
                {note && ` ${t(note)}`}
              </span>
            </label>
          );
        })}
      </div>
      <p className={ROW_DESC}>
        {t(
          "Not in the file: downloads, Subling words, game sources, saved music queues, reader backgrounds, DJ sounds, GIFs, and covers you added.",
        )}
      </p>
    </SettingsModal>
  );
}

function RestoreConfirm({
  backup,
  applying,
  error,
  onConfirm,
  onCancel,
}: {
  backup: Backup;
  applying: boolean;
  error: boolean;
  onConfirm: (backup: Backup) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const whose = useWhoseBackup(backup);
  const [chosen, setChosen] = useState<BackupPerson | null>(null);
  const mustChoose = !!whose && whose.choices.length > 0 && !chosen;
  const mine = useMemo(() => whose?.of(chosen) ?? backup, [backup, chosen]);
  const when = backup.exportedAt
    ? new Date(backup.exportedAt).toLocaleString()
    : t("an unknown date");
  const sections = backupSections(backup);

  return (
    <SettingsModal
      open
      onClose={onCancel}
      dismissible={!applying}
      title={whose ? whose.question(null, t) : t("Restore this backup?")}
      sub={
        mustChoose
          ? undefined
          : t(
              "This file has {n} saved entries. Its settings take the place of yours, and its lists are added to yours. Nothing is taken off your lists.",
              { n: String(backupKeyCount(mine)) },
            )
      }
      actions={
        <>
          <SButton disabled={applying} onClick={onCancel}>
            {t("Cancel")}
          </SButton>
          <SButton
            variant="primary"
            disabled={applying || mustChoose || whose?.onlyGrownUps}
            onClick={() => onConfirm(mine)}
          >
            {applying ? t("Restoring...") : whose ? t("Add") : t("Restore and reload")}
          </SButton>
        </>
      }
    >
      {error && (
        <p role="alert" className="text-[15px] text-danger">
          {t(
            "Restore did not finish. Some settings may already have changed. Free some storage, then try again.",
          )}
        </p>
      )}
      {whose && whose.choices.length > 0 && (
        <div
          role="radiogroup"
          aria-label={whose.question(null, t)}
          className="flex max-h-[40vh] flex-col overflow-y-auto"
        >
          {whose.choices.map((person, at) => (
            <label
              key={person.id}
              className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[8px] px-3 text-[16.5px] leading-[24px] text-ink hover:bg-elevated"
            >
              <input
                type="radio"
                name="whose-backup"
                checked={chosen?.id === person.id}
                disabled={applying}
                onChange={() => setChosen(person)}
                className="h-4 w-4 shrink-0 accent-ink"
              />
              <span className="min-w-0 break-words">{personName(person, at, t)}</span>
            </label>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {sections.map((key) => (
          <span
            key={key}
            className="rounded-[8px] bg-elevated px-3 py-1.5 text-[15.5px] leading-[22px] text-ink-muted"
          >
            {t(backupSectionLabel(key))}
          </span>
        ))}
      </div>

      {backup.withoutKeys && (
        <p className={`max-w-[66ch] ${ROW_DESC}`}>
          {t("There are no sign-ins or keys in this file. The ones on this device stay.")}
        </p>
      )}

      <div className="flex items-start gap-2.5 rounded-[10px] bg-elevated px-4 py-3">
        <Info size={18} className="mt-[2px] shrink-0 text-ink-subtle" />
        <p className={`max-w-[66ch] ${ROW_DESC}`}>
          {t("Saved {when} from Pier {app}. Your Stremio sign-in stays as is.", {
            when,
            app: backup.app,
          })}
        </p>
      </div>
    </SettingsModal>
  );
}
