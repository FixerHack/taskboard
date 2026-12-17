// Таймер обліку часу: локальний (на пристрої); при зупинці створює подію time.log.
export interface ActiveTimer {
  taskId: string;
  startedAt: number;
}

export function getTimer(): ActiveTimer | null {
  try {
    return JSON.parse(localStorage.getItem('timer') ?? 'null') as ActiveTimer | null;
  } catch {
    return null;
  }
}

export function startTimer(taskId: string): void {
  localStorage.setItem('timer', JSON.stringify({ taskId, startedAt: Date.now() }));
}

export function stopTimer(): ActiveTimer | null {
  const t = getTimer();
  localStorage.removeItem('timer');
  return t;
}
