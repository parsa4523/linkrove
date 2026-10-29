// Shared modal skeleton extracted from the add-bookmark / tag-picker dialogs:
// fixed backdrop (click-to-close) + centered 440px panel.
import type { ReactNode } from "react";

interface ModalOverlayProps {
  children: ReactNode;
  onClose: () => void;
}

export const ModalOverlay = ({ children, onClose }: ModalOverlayProps) => (
  <div className="app-no-drag fixed inset-0 z-50">
    <div
      aria-hidden
      className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
      onClick={onClose}
    />
    <div className="border-line bg-surface shadow-float absolute top-[18%] left-1/2 w-[min(440px,90vw)] -translate-x-1/2 rounded-2xl border p-5">
      {children}
    </div>
  </div>
);
