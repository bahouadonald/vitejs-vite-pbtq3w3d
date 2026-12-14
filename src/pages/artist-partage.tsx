// DiscouvrirStat — utilisé par la page Découvrir (App.tsx) : séparé de
// artist.tsx pour que le tableau de bord artiste ne se charge qu'à la demande.
import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import type { CSSProperties } from 'react';
import { auth, db } from '../firebase';
import {
  collection, addDoc, doc, updateDoc, deleteDoc, setDoc, getDoc, getDocs,
  onSnapshot, query, orderBy, where, limit,
} from 'firebase/firestore';
import {
  signInWithEmailAndPassword, signOut, onAuthStateChanged,
  createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup,
} from 'firebase/auth';
import { QRCodeCanvas } from 'qrcode.react';
import {
  C, S, ADMIN_EMAIL, demanderResetPassword, envoyerNotification, CLOUDINARY_CLOUD,
  CLOUDINARY_UPLOAD_PRESET, BASE_URL, optimImg, logTx, lancerPaiementGeniusPay, LOGO_B64,
  badgeStyle, KIFFEMENTS, CATEGORIES_AUDIO, CATEGORIES_VIDEO, PRIX_PUBLICATION, COIN_OSCART_SYMBOLE,
  activerNotificationsPush, RECHARGES, notifierAdminEnregistrement,
  scansUtilises,
} from '../lib/utils';
import {
  ChangerMotDePasse, Logo, OSCART_TO_FCFA, OSCART_TO_EUR, OSCART_TO_USD, PALIERS_CONCOURS_DEFAUT, Lien,
} from '../components/shared';

// ─────────────────────────────────────────────
// DECOUVRIR STAT — stats sous chaque contenu
// ─────────────────────────────────────────────
export function DiscouvrirStat({ qrId, buzz, partages }: { qrId: string, buzz: number, partages?: number }) {
  const [kiffs, setKiffs] = useState(0);
  const [comments, setComments] = useState(0);
  const [coins, setCoins] = useState(0);

  useEffect(() => {
    if (!qrId) return;
    // getDocs au lieu de onSnapshot pour éviter les requêtes temps réel
    getDoc(doc(db,'kiffs_compteur', qrId)).then(s => setKiffs(s.exists() ? (s.data().total || 0) : 0));
    getDocs(query(collection(db,'commentaires'),where('qrId','==',qrId))).then(s => setComments(s.size));
    getDocs(query(collection(db,'cadeaux'),where('qrId','==',qrId))).then(s => {
      setCoins(s.docs.reduce((t,d) => t+(d.data().coins||0),0));
    });
  }, [qrId]);

  const stat = (label: string, val: number) => (
    <span style={{ color:'#4a5878', fontSize:11, display:'flex', alignItems:'center', gap:3 }}>
      <span style={{ fontWeight:700, color:'#8098b8' }}>{val.toLocaleString()}</span> {label}
    </span>
  );

  return <>
    {stat('Kiffs', kiffs)}
    {stat('Commentaires', comments)}
    {coins > 0 && stat('Oscart', coins)}
    {stat('Buzz', buzz)}
    {stat('Partages', partages || 0)}
  </>;
}
