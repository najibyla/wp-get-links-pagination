/**
 * Génération du CSV.
 * Séparateur imposé : point-virgule (;)
 * Colonnes : Titre;Lien
 */

import { writeFile } from 'node:fs/promises';

const SEPARATOR = ';';
const BOM = '﻿'; // permet à Excel d'ouvrir l'UTF-8 sans casser les accents

/**
 * Échappe un champ CSV : si le champ contient le séparateur, un guillemet
 * ou un retour à la ligne, on l'entoure de guillemets et on double les
 * guillemets internes (règle RFC 4180).
 * @param {string} value
 * @returns {string}
 */
export function escapeCsvField(value) {
  const text = String(value ?? '');

  if (text.includes(SEPARATOR) || text.includes('"') || /[\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Sérialise les entrées en une chaîne CSV.
 * @param {Array<{title: string, url: string}>} items
 * @returns {string}
 */
export function toCsv(items) {
  const lines = [['Titre', 'Lien'].join(SEPARATOR)];

  for (const item of items) {
    lines.push([escapeCsvField(item.title), escapeCsvField(item.url)].join(SEPARATOR));
  }

  return lines.join('\r\n') + '\r\n';
}

/**
 * Écrit le fichier CSV sur le disque.
 * @param {string} filePath
 * @param {Array<{title: string, url: string}>} items
 */
export async function writeCsv(filePath, items) {
  await writeFile(filePath, BOM + toCsv(items), 'utf8');
}
