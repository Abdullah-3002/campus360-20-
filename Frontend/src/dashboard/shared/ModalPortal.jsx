import { useEffect } from 'react';
import { createPortal } from 'react-dom';

/**
 * Render modals on document.body so they cover the full viewport
 * (dashboard sidebar uses z-index and would otherwise clip/cover fixed modals).
 */
export default function ModalPortal({ isOpen, children }) {
    useEffect(() => {
        if (!isOpen) return undefined;
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = prev;
        };
    }, [isOpen]);

    if (!isOpen) return null;
    return createPortal(children, document.body);
}
