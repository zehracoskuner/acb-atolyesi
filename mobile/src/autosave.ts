export function createAutosave(save: () => void, delay = 1400, maxWait = 5000) {
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(debounce);
    clearTimeout(deadline);
    debounce = deadline = undefined;
  };
  const flush = () => {
    cancel();
    save();
  };
  return {
    cancel,
    schedule() {
      clearTimeout(debounce);
      debounce = setTimeout(flush, delay);
      deadline ??= setTimeout(flush, maxWait);
    },
  };
}
