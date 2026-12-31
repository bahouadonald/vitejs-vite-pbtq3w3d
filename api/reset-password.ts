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

// ─────────────────────────────────────────────
// MOT DE PASSE OUBLIÉ — on envoie un LIEN de réinitialisation.
// Le mot de passe actuel n'est JAMAIS modifié ici : il ne change que lorsque
// la personne choisit elle-même son nouveau mot de passe via le lien.
// (Avant : un mot de passe temporaire était appliqué AVANT l'envoi du mail ;
// si le mail ne partait pas, le compte devenait inaccessible.)
// Expéditeur : le domaine doniel.art, vérifié chez Resend (comme /api/notify).
// ─────────────────────────────────────────────
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();

  if (initError) return res.status(500).json({ error: 'CONFIG: ' + initError });

  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'Email manquant' });

  const emailClean = String(email).trim().toLowerCase();

  try {
    // 1. Vérifier que le compte existe
    try {
      await admin.auth().getUserByEmail(emailClean);
    } catch (e) {
      // Sécurité : succès même si l'email n'existe pas (on ne révèle pas qui est inscrit)
      return res.status(200).json({ ok: true });
    }

    // 2. Lien de réinitialisation Firebase (la personne choisit son nouveau mot de passe)
    const lien = await admin.auth().generatePasswordResetLink(emailClean);

    // 3. Envoi du mail
    const emailResp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Doniel Zik <notifications@doniel.art>',
        to: [emailClean],
        subject: 'Réinitialiser votre mot de passe — Doniel Zik',
        html: `
          <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#ffffff;color:#1a2340;border-radius:16px;border:1px solid #dce6f7;">
            <h1 style="color:#1E6FD9;font-size:22px;margin:0 0 12px;">Doniel Zik</h1>
            <p style="font-size:15px;line-height:1.6;">Bonjour,</p>
            <p style="font-size:15px;line-height:1.6;">
              Vous avez demandé à réinitialiser votre mot de passe. Touchez le bouton ci-dessous pour en choisir un nouveau.
            </p>
            <p style="text-align:center;margin:26px 0;">
              <a href="${lien}" style="display:inline-block;background:#1E6FD9;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 26px;border-radius:12px;">Choisir un nouveau mot de passe</a>
            </p>
            <p style="font-size:13px;line-height:1.6;color:#5a7090;">
              Votre mot de passe actuel reste valable tant que vous n'en avez pas choisi un nouveau.
              Si vous n'êtes pas à l'origine de cette demande, ignorez simplement ce message.
            </p>
            <p style="font-size:13px;color:#5a7090;">— L'équipe Doniel Zik</p>
          </div>
        `,
      }),
    });

    if (!emailResp.ok) {
      const errText = await emailResp.text();
      console.error('Resend error:', errText);
      return res.status(500).json({ error: 'Email non envoyé' });
    }

    return res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error('reset-password error:', err.message);
    return res.status(500).json({ error: err.message });
  }
}
