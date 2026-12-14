// PairingBanner: top-of-panel inline prompt when another device requests
// pairing while the user is browsing bookmarks.
import type { IncomingPairingRequestView } from "../../lib/bridge";
import { bookmarkBridge } from "../../lib/bridge";
import type { ToastSpec } from "../feedback/toast";

interface PairingBannerProps {
  readonly ownerId: string;
  readonly ownerMnemonic: string;
  readonly requests: readonly IncomingPairingRequestView[];
  readonly showToast: (spec: ToastSpec) => void;
}

export const PairingBanner = ({
  ownerId,
  ownerMnemonic,
  requests,
  showToast,
}: PairingBannerProps) => {
  const [req] = requests;
  if (req === undefined) {
    return null;
  }

  const handleApprove = (): void => {
    void (async () => {
      try {
        const approved = await bookmarkBridge().syncApprovePairingRequest({
          ownerId,
          ownerMnemonic,
          requestId: req.requestId,
        });
        if (!approved) {
          showToast({
            message: "Pairing request expired. Try pairing again.",
          });
        }
      } catch {
        showToast({ message: "Could not approve pairing request." });
      }
    })();
  };

  const handleDecline = (): void => {
    void (async () => {
      try {
        await bookmarkBridge().syncDeclinePairingRequest(req.requestId);
      } catch {
        showToast({ message: "Could not decline pairing request." });
      }
    })();
  };

  return (
    <div className="border-line bg-accent-soft/60 app-no-drag flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs">
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <span className="text-ink">
          <strong>{req.deviceName}</strong> wants to sync with this library —
          confirm code{" "}
          <span className="font-mono font-semibold tracking-wider">
            {req.sasCode}
          </span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            className="bg-accent text-on-accent rounded-full px-3 py-1 text-xs font-medium"
            onClick={handleApprove}
            type="button"
          >
            Approve
          </button>
          <button
            className="border-line bg-surface text-ink rounded-full border px-3 py-1 text-xs font-medium"
            onClick={handleDecline}
            type="button"
          >
            Decline
          </button>
        </div>
      </div>
    </div>
  );
};
