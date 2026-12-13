type LogContext = Record<string, unknown>;

function contextSuffix(context?: LogContext): string {
  if (!context || Object.keys(context).length === 0) return '';
  return ` ${Object.entries(context).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`).join(' ')}`;
}

export const Logger = {
  log(message: string, context?: LogContext): void {
    console.log(`[${new Date().toISOString()}] ${message}${contextSuffix(context)}`);
  },
  error(message: string, error?: unknown, context?: LogContext): void {
    console.error(`[${new Date().toISOString()}] ${message}${contextSuffix(context)}`, error ?? '');
  },
};
