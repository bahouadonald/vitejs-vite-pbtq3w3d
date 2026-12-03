import type { VercelRequest, VercelResponse } from '@vercel/node';
import admin from 'firebase-admin';

// ── Initialiser Firebase Admin une seule fois (via service account en Base64) ──
let initError = '';
if (!admin.apps.length) {
  try {
    const saBase64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '';
    if (!saBase64) {
      initError = 'Variable FIREBASE_SERVICE_ACCOUNT_BASE64 absente ou vide';
    } else {
      const decoded = Buffer.from(saBase64, 'base64').toString('utf-8');
      let saJson;
      try {
        saJson = JSON.parse(decoded);
      } catch (e) {
        initError = `Decodage invalide. Longueur Base64=${saBase64.length}, longueur decodee=${decoded.length}, debut decode="${decoded.slice(0, 40)}"`;
      }
      if (saJson) {
        if (!saJson.private_key || !saJson.client_email) {
          initError = 'JSON decode mais champs private_key/client_email manquants';
        } else {
          admin.initializeApp({ credential: admin.credential.cert(saJson) });
        }
      }
    }
  } catch (e: any) {
    initError = 'Init exception: ' + (e?.message || String(e));
  }
}

// ── Liste des admins autorisés à redéfinir les mots de passe ──
const ADMINS = [
  'bdonaldservices@gmail.com',
  'bigb80313@icloud.com',
  'ruthssgoudo@gmail.com',
  'kboklay13@gmail.com',
  'w.biastace@gmail.com',
  'bokobillionaire@gmail.com',
];

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();

  if (initError) return res.status(500).json({ error: 'CONFIG: ' + initError });

  // Action « supprimer-compte » : traite une demande de suppression (Google Play / RGPD)
  if ((req.body || {}).action === 'supprimer-compte') return supprimerCompte(req, res);

  const { idToken, targetEmail, newPassword } = req.body;
  if (!idToken || !targetEmail || !newPassword) {
    return res.status(400).json({ error: 'Paramètres manquants' });
  }

  // 1. Vérifier que l'appelant est bien un admin connecté
  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(idToken);
  } catch (e) {
    return res.status(401).json({ error: 'Session invalide' });
  }
  const callerEmail = (decoded.email || '').toLowerCase();
  if (!ADMINS.includes(callerEmail)) {
    return res.status(403).json({ error: 'Action réservée aux administrateurs' });
  }

  // 2. Valider le nouveau mot de passe
  if (String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Le mot de passe doit faire au moins 6 caractères' });
  }

  // 3. Redéfinir le mot de passe du compte cible
  try {
    const user = await admin.auth().getUserByEmail(String(targetEmail).trim().toLowerCase());
    await admin.auth().updateUser(user.uid, { password: String(newPassword) });
    return res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error('admin-set-password error:', err.message);
    if (err.code === 'auth/user-not-found') {
      return res.status(404).json({ error: 'Aucun compte avec cet email' });
    }
    return res.status(500).json({ error: err.message });
  }
}


// ─────────────────────────────────────────────
// Suppression d'un compte et de ses données personnelles.
// Appelé depuis l'admin (onglet « Suppressions ») : { action, idToken, demandeId }.
// Supprime le compte de connexion et les données liées à la personne.
// Les traces de paiement (transactions, ventes) sont conservées : obligation comptable.
// ─────────────────────────────────────────────
async function supprimerCompte(req: VercelRequest, res: VercelResponse) {
  const { idToken, demandeId } = req.body || {};
  if (!idToken || !demandeId) return res.status(400).json({ error: 'Paramètres manquants' });
  let decoded;
  try { decoded = await admin.auth().verifyIdToken(idToken); }
  catch { return res.status(401).json({ error: 'Session invalide' }); }
  const callerEmail = (decoded.email || '').toLowerCase();
  if (!ADMINS.includes(callerEmail)) return res.status(403).json({ error: 'Action réservée aux administrateurs' });

  const db = admin.firestore();
  const refDemande = db.collection('demandes_suppression').doc(String(demandeId));
  const demande = await refDemande.get();
  if (!demande.exists) return res.status(404).json({ error: 'Demande introuvable' });
  const d = demande.data() || {};
  let uid: string = d.userId || '';
  let email: string = (d.email || '').toLowerCase();

  // Retrouver le compte (par uid, sinon par email)
  let compteSupprime = false;
  try {
    const u = uid ? await admin.auth().getUser(uid) : await admin.auth().getUserByEmail(email);
    uid = u.uid; email = (u.email || email).toLowerCase();
    await admin.auth().deleteUser(u.uid);
    compteSupprime = true;
  } catch (e: any) {
    if (e?.code !== 'auth/user-not-found') return res.status(500).json({ error: e.message });
  }

  const compte: Record<string, number> = {};
  const effacer = async (nom: string, champ: string, valeur: string) => {
    if (!valeur) return;
    const snap = await db.collection(nom).where(champ, '==', valeur).get();
    for (let i = 0; i < snap.docs.length; i += 400) {
      const lot = db.batch();
      snap.docs.slice(i, i + 400).forEach(x => lot.delete(x.ref));
      await lot.commit();
    }
    compte[nom] = (compte[nom] || 0) + snap.size;
  };
  await effacer('zikotheque', 'uid', uid);
  await effacer('playlists', 'uid', uid);
  await effacer('coins_solde', 'uid', uid);
  await effacer('coins_solde', 'email', email);
  await effacer('fcm_tokens', 'email', email);
  await effacer('notifications', 'to', email);
  // Historique d'écoute : documents « {uid}__{contenu} »
  if (uid) {
    const h = await db.collection('historique_ecoute')
      .where(admin.firestore.FieldPath.documentId(), '>=', uid + '__')
      .where(admin.firestore.FieldPath.documentId(), '<', uid + '__\uf8ff').get();
    const lot = db.batch(); h.docs.forEach(x => lot.delete(x.ref)); if (h.size) await lot.commit();
    compte.historique_ecoute = h.size;
    await db.collection('studio_credits').doc(uid).delete().catch(() => {});
    await db.collection('studio_priorite').doc(uid).delete().catch(() => {});
  }

  await refDemande.update({
    statut: 'traitee', traiteeLe: new Date().toISOString(), traiteePar: callerEmail,
    compteSupprime, donneesEffacees: compte,
  });
  return res.status(200).json({ ok: true, compteSupprime, donneesEffacees: compte });
}
