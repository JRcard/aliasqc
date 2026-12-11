/** Somme de contrôle de Luhn (NAS, cartes de crédit). Reçoit des chiffres seulement. */
export function luhn(numero: string): boolean {
  if (!/^\d+$/.test(numero)) return false;
  let somme = 0;
  for (let i = 0; i < numero.length; i++) {
    let n = Number(numero[numero.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    somme += n;
  }
  return somme % 10 === 0;
}
