# Transfer download checkpoint

The live Apps Script deployment was updated in place to version 3. The same
deployment URL and token remain in use. The attached patch documents the change
against the deployed version 2 Code.gs, not against the older repository
inventory-transfers.gs. It adds a content revision, does not clear rows and
does not change the existing sync or reserve triggers.

The Edge Function stages the native XLSX, SHA-256, administrator ID, sheet
revision and database snapshot; it refuses to stage a download if the active
database snapshot changed while downloading. This is not a period-close
operation. The legacy direct archive workflow is not part of this checkpoint.

Before implementing close, reconcile IDs and all data fields between the
actual matrix and the database, and implement a durable, idempotent close with
an archive saved before clearing the sheet. No automatic clearing is enabled.

