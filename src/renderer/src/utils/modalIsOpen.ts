const MODAL_SELECTOR = '[aria-modal="true"], dialog[open]';

export function modalIsOpen(ownerDocument: Document = document): boolean {
  return Array.from(ownerDocument.querySelectorAll(MODAL_SELECTOR)).some((modal) => !modal.closest("[inert]"));
}
