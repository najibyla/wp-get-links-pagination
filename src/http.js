/**
 * Client HTTP partagé (Axios) + petits utilitaires réseau.
 */

import axios from 'axios';

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/124.0 Safari/537.36 wp-get-links/1.0';

export const http = axios.create({
  timeout: 20000,
  maxRedirects: 5,
  headers: {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
  },
  // On gère nous-mêmes les codes d'erreur (l'API REST renvoie un 400 en fin
  // de pagination, ce n'est pas une erreur fatale pour nous).
  validateStatus: (status) => status >= 200 && status < 500,
});

/**
 * Pause (politesse envers le serveur cible / limitation de débit).
 * @param {number} ms
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * GET avec quelques tentatives en cas d'erreur réseau ou de 429/5xx.
 * @param {string} url
 * @param {object} [options] options Axios
 * @param {number} [retries]
 * @returns {Promise<import('axios').AxiosResponse>}
 */
export async function getWithRetry(url, options = {}, retries = 2) {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await http.get(url, options);

      // 429 (trop de requêtes) : on attend puis on retente.
      if (response.status === 429 && attempt < retries) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(1000 * (attempt + 1));
      }
    }
  }

  throw lastError;
}

/**
 * Extrait l'origine (protocole + domaine) d'une URL de base fournie par
 * l'utilisateur, qui peut contenir un chemin ou une query (ex: "/?s=").
 * @param {string} baseUrl
 * @returns {string} ex: "https://www.monsite.com"
 */
export function getOrigin(baseUrl) {
  const parsed = new URL(baseUrl);
  return parsed.origin;
}
