/** Form tag classes for task priority. Used with `fm-tag`. High is a warning, low is muted. */
export function getTaskPriorityTagClass(priority?: string | null): string {
  if (priority === 'high') return 'fm-tag--warn';
  if (priority === 'low') return 'text-form-muted';
  return '';
}

export function formatTaskPriorityLabel(priority?: string | null): string {
  const value = String(priority || 'medium');
  return value.charAt(0).toUpperCase() + value.slice(1);
}
