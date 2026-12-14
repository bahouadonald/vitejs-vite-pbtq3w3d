// api/_studio-nettoyage.js
// Nettoyage automatique du Studio (lancé chaque nuit par Vercel, voir vercel.json).
// Supprime les projets dont l'aperçu a été livré il y a plus de 60 jours sans
// paiement, ainsi que les projets annulés depuis plus de 60 jours : la fiche
// Firestore ET les fichiers audio sur Cloudinary.
// Les projets payés (livrés) ne sont JAMAIS supprimés.
//
// Variables d'environnement Vercel à ajouter :
//   CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET  (Cloudinary → Settings → API Keys)
//   CRON_SECRET (une longue phrase au hasard : Vercel l'envoie avec chaque appel du cron)
// Sans les clés Cloudinary, rien n'est supprimé (sinon les fichiers resteraient orphelins).

import { adminApp } from './_studio-admin.js';

const CLOUD = 'drjp8ht84';
const JOURS = 60;
const STATUTS_NON_PAYES = ['extrait_dispo', 'propositions_dispo', 'annule'];

// « https://res.cloudinary.com/drjp8ht84/video/upload/v123/dossier/nom.webm » → { type: 'video', id: 'dossier/nom' }
function idCloudinary(url) {
  const m = /res\.cloudinary\.com\/[^/]+\/(image|video|raw)\/upload\/(?:[^/]*,[^/]*\/)*(?:v\d+\/)?(.+)$/.exec(url || '');
  if (!m) return null;
  const id = m[1] === 'raw' ? m[2] : m[2].replace(/\.[a-z0-9]+$/i, '');
  return { type: m[1], id };
}

function urlsDuProjet(p, livrable) {
  const urls = [p.beatUrl, p.fichierUrl, p.mixageUrl, p.apercuUrl, p.extraitUrl, livrable?.finalUrl, p.finalUrl];
  (p.pistes || []).forEach(x => urls.push(x.url));
  (p.pistesFinales || []).forEach(x => urls.push(x.url));
  (p.propositions || []).forEach(x => urls.push(x.demoApercu, x.instruApercu));
  (livrable?.propositions || []).forEach(x => urls.push(x.demoUrl, x.instruUrl));
  return urls.filter(Boolean);
}

async function supprimerFichiers(urls, cle, secret) {
  const parType = {};
  urls.map(idCloudinary).filter(Boolean).forEach(({ type, id }) => { (parType[type] = parType[type] || []).push(id); });
  const auth = 'Basic ' + Buffer.from(`${cle}:${secret}`).toString('base64');
  for (const [type, ids] of Object.entries(parType)) {
    for (let i = 0; i < ids.length; i += 100) {
      const q = ids.slice(i, i + 100).map(id => 'public_ids[]=' + encodeURIComponent(id)).join('&');
      const r = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/resources/${type}/upload?${q}`, { method: 'DELETE', headers: { Authorization: auth } });
      if (!r.ok) throw new Error(`Cloudinary ${r.status} : ${(await r.text()).slice(0, 200)}`);
    }
  }
}

export async function nettoyerStudio(req, res) {
  const secretCron = process.env.CRON_SECRET;
  if (!secretCron || req.headers.authorization !== `Bearer ${secretCron}`) return res.status(401).json({ error: 'Non autorisé' });
  const cle = process.env.CLOUDINARY_API_KEY, secret = process.env.CLOUDINARY_API_SECRET;
  if (!cle || !secret) return res.status(200).json({ ok: false, raison: 'Clés Cloudinary absentes : rien supprimé.' });

  const db = adminApp().firestore();
  const limite = new Date(Date.now() - JOURS * 24 * 3600 * 1000).toISOString();
  const snap = await db.collection('studio_projets').where('statut', 'in', STATUTS_NON_PAYES).get();
  const supprimes = [], erreurs = [];
  for (const d of snap.docs) {
    const p = d.data();
    if (p.payeLe) continue;
    const depuis = p.apercuLe || p.propositionsLe || p.annuleLe || p.majLe || p.createdAt || '';
    if (!depuis || depuis > limite) continue;
    try {
      const refL = db.collection('studio_livrables').doc(d.id);
      const lv = await refL.get();
      await supprimerFichiers(urlsDuProjet(p, lv.exists ? lv.data() : null), cle, secret);
      if (lv.exists) await refL.delete();
      await d.ref.delete();
      supprimes.push(d.id);
    } catch (e) { erreurs.push(`${d.id} : ${e.message}`); }
  }
  return res.status(200).json({ ok: true, supprimes: supprimes.length, erreurs });
}
