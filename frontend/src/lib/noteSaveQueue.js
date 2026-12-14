export function changedNoteFields(value, previous, fields) {
  return Object.fromEntries(fields.filter(key => value[key] !== previous[key]).map(key => [key, value[key]]));
}

// Serialize writes and acknowledge only the revision actually saved by the server.
export function createNoteSaveQueue(write, onStatus = () => {}, onSaved = () => {}, editableFields) {
  let draft = null, savedDraft = null, revision = 0, savedRevision = 0, pending = null;
  return {
    reset(value) { draft = value; savedDraft = value; revision = 0; savedRevision = 0; onStatus("idle"); },
    change(value) { draft = value; revision++; onStatus("dirty"); },
    isDirty() { return revision !== savedRevision; },
    changes() { return draft && savedDraft && editableFields ? changedNoteFields(draft, savedDraft, editableFields) : {}; },
    flush() {
      if (pending) return pending;
      pending = (async () => {
        while (revision !== savedRevision) {
          const version = revision, snapshot = draft;
          onStatus("saving");
          try {
            const item = await write(snapshot, savedDraft);
            if (editableFields) {
              draft = { ...item, ...changedNoteFields(draft, snapshot, editableFields) };
              savedDraft = item;
            } else {
              savedDraft = snapshot;
            }
            savedRevision = version;
            onSaved(item, draft);
          }
          catch { onStatus("error"); return false; }
        }
        onStatus(savedRevision ? "saved" : "idle");
        return true;
      })().finally(() => { pending = null; });
      return pending;
    },
  };
}
