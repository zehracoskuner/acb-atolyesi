export function mountResultMotion(container: HTMLElement, source: string, format: string, position?: string): (() => void) | undefined;
export function watchResultMotion(container: HTMLElement, source: string, format: string, position: string,
  shouldPlay: (active: boolean, reduced: boolean) => boolean): () => void;
