/** N'affiche jamais une valeur complète : la sortie peut elle-même être lue par une IA. */
export function apercu(valeur: string): string {
  const c = [...valeur];
  if (c.length <= 4) return '*'.repeat(c.length);
  return c.slice(0, 2).join('') + '*'.repeat(c.length - 4) + c.slice(-2).join('');
}
