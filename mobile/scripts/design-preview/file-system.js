export const documentDirectory = 'file:///qa/';
export const makeDirectoryAsync = async () => {};
export const getInfoAsync = async file => ({ exists: localStorage.getItem(file) !== null || file.endsWith('/') && Object.keys(localStorage).some(key => key.startsWith(file)) });
export const readAsStringAsync = async file => localStorage.getItem(file);
export const writeAsStringAsync = async (file, value) => localStorage.setItem(file, value);
export const readDirectoryAsync = async dir => Object.keys(localStorage).filter(key => key.startsWith(dir)).map(key => key.slice(dir.length));
export const deleteAsync = async file => {
  localStorage.removeItem(file);
  if (file.endsWith('/')) for (const key of Object.keys(localStorage)) if (key.startsWith(file)) localStorage.removeItem(key);
};
