import { useState } from "react";
import { Dialog } from "./Dialog";
import type { Account } from "../lib/types";
import { accountsError, blankAccount, cleanAccounts } from "../lib/types";
import { AccountFields } from "./AccountFields";
import { CommunityConsent } from "./CommunityConsent";

interface Props {
  accounts: Account[];
  gameCounts: Map<string, number>;
  onSave: (accounts: Account[]) => void;
  onClose: () => void;
  isDemo: boolean;
}

/**
 * Add, rename, and remove accounts after setup. Before this existed the only
 * route to a second account was "Change folder", which wipes the cache — but
 * identity is resolved at query time (decision 1 in CLAUDE.md), so changing it
 * costs one recompute and never a re-parse.
 */
export function AccountsEditor({ accounts, gameCounts, onSave, onClose, isDemo }: Props) {
  const [draft, setDraft] = useState<Account[]>(accounts.length ? accounts : [blankAccount(0)]);
  const error = accountsError(draft);
  // Compare cleaned, so whitespace or a lower-case retype isn't "a change".
  const cleaned = cleanAccounts(draft);
  const changed =
    cleaned.length !== accounts.length ||
    cleaned.some((a, i) => a.code !== accounts[i]?.code || (a.label ?? "") !== (accounts[i]?.label ?? ""));

  return (
    <Dialog title="My account" onClose={onClose}>
      <p className="hint" style={{ marginTop: 4 }}>
        Every account listed here counts as you. Games are pooled across all of them, and the Account filter
        splits them back apart. Labels show up as <b>Main (ABCD#123)</b> in filters and tables.
      </p>

      <AccountFields accounts={draft} onChange={setDraft} gameCounts={gameCounts} />

      <div className="acct-actions">
        <button className="primary" disabled={error !== null || !changed} onClick={() => onSave(cleanAccounts(draft))}>
          Save
        </button>
        <button className="ghost" onClick={onClose}>
          Cancel
        </button>
        {error !== null && (
          <span className="acct-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <p className="hint">
        Changing accounts re-reads the replays already in your cache — nothing is re-parsed and nothing is lost.
      </p>

      <CommunityConsent isDemo={isDemo} />
    </Dialog>
  );
}
