function releaseSettledPreload(event: Event): void {
  const { target } = event;
  if (target instanceof HTMLLinkElement && target.rel === "modulepreload") target.remove();
}

export function releaseModulePreloadLinks(head: HTMLHeadElement): () => void {
  head.addEventListener("load", releaseSettledPreload, true);
  head.addEventListener("error", releaseSettledPreload, true);
  return () => {
    head.removeEventListener("load", releaseSettledPreload, true);
    head.removeEventListener("error", releaseSettledPreload, true);
  };
}
