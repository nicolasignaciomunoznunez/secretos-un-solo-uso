const dateTime = new Intl.DateTimeFormat('es-CL', { dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' });
const decimal = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });

export const formatDate = (value) => dateTime.format(new Date(value));

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  return bytes < 1024 * 1024 ? `${decimal.format(bytes / 1024)} KB` : `${decimal.format(bytes / 1024 / 1024)} MB`;
}
