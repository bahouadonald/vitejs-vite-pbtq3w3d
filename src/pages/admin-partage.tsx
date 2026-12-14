// ─────────────────────────────────────────────
// Morceaux de l'admin utilisés AILLEURS sur le site (pubs, signatures
// artiste). Séparés de admin.tsx pour que le panneau admin ne soit chargé
// que lorsqu'on ouvre /admin (site plus rapide pour tout le monde).
// ─────────────────────────────────────────────
import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import type { CSSProperties } from 'react';
import { auth, db } from '../firebase';
import {
  collection, addDoc, doc, updateDoc, deleteDoc, setDoc, getDocs, onSnapshot, query, orderBy, where, limit, writeBatch,
} from 'firebase/firestore';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import { QRCodeSVG, QRCodeCanvas } from 'qrcode.react';
import {
  C, S, ADMIN_EMAIL, estSuperAdmin, estAdmin, demanderResetPassword, envoyerNotification,
  notifierAdminEnregistrement, CLOUDINARY_CLOUD, CLOUDINARY_UPLOAD_PRESET, BASE_URL, optimImg,
  logTx, lancerPaiementGeniusPay, MSG_INVIT_ARTISTE, tabStyle, badgeStyle, formatSize,
  COIN_OSCART_SYMBOLE, KIFFEMENTS, CATEGORIES_AUDIO, CATEGORIES_VIDEO, PRIX_PUBLICATION,
  generatePochettes,
  scansUtilises,
} from '../lib/utils';
import {
  WhatsAppLink, BoutonResetAdmin, ChangerMotDePasse, cleanName, Logo, SIGNATURES, Lien,
  OSCART_TO_FCFA, OSCART_TO_EUR, OSCART_TO_USD, PALIERS_CONCOURS_DEFAUT, numeroWhatsApp,
} from '../components/shared';

// ─────────────────────────────────────────────
// SIGNATURES ARTISTE TAB — voir donateurs + offrir signature
// ─────────────────────────────────────────────
export function SignaturesArtisteTab({ artistEmail }: { artistEmail: string }) {
  const [donateurs, setDonateurs] = useState<any[]>([]);
  const [offreModal, setOffreModal] = useState<any>(null);
  const [sent, setSent] = useState(false);
  const [typeChoisi, setTypeChoisi] = useState<any>(null);
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState<'image'|'video'>('image');
  const [uploadingSig, setUploadingSig] = useState(false);
  const [sigMsg, setSigMsg] = useState('');
  // Champs spécifiques selon le type de signature
  const [sigDate, setSigDate] = useState('');        // Accès VIP / Dans son clip présentiel
  const [sigDetails, setSigDetails] = useState('');  // Infos (lieu, précisions...)
  const [clipMode, setClipMode] = useState<'presentiel'|'challenge'>('presentiel'); // Dans son clip

  useEffect(() => {
    // Récupérer tous les kiffements reçus, groupés par donateur
    const unsub = onSnapshot(
      query(collection(db,'cadeaux'), where('artistEmail','==',artistEmail)),
      snap => {
        const parDonateur: any = {};
        snap.docs.forEach(d => {
          const data = d.data();
          const key = data.userId || data.userName;
          if (!parDonateur[key]) {
            parDonateur[key] = { userId: data.userId, userName: data.userName || 'Fan', userEmail: data.userEmail || '', totalOscart: 0, count: 0, byType: {} };
          }
          parDonateur[key].totalOscart += (data.coins || 0);
          parDonateur[key].count += 1;
          const kid = data.kiffementId; if (kid) parDonateur[key].byType[kid] = (parDonateur[key].byType[kid] || 0) + 1;
        });
        setDonateurs(Object.values(parDonateur).sort((a:any,b:any) => b.totalOscart - a.totalOscart));
      }
    );
    return unsub;
  }, [artistEmail]);

  const uploadSignature = async (f: File) => {
    setUploadingSig(true); setSigMsg('');
    const isVid = f.type.startsWith('video');
    setMediaType(isVid ? 'video' : 'image');
    try {
      const fd = new FormData();
      fd.append('file', f); fd.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/${isVid?'video':'image'}/upload`, { method:'POST', body: fd });
      const data = await res.json();
      if (data.secure_url) { setMediaUrl(data.secure_url); setSigMsg('Contenu prêt.'); }
      else setSigMsg('Erreur upload.');
    } catch { setSigMsg('Erreur upload.'); }
    setUploadingSig(false);
  };

  const offrirSignature = async () => {
    if (!offreModal || !typeChoisi) return;
    const t = typeChoisi.id;
    // Validation selon le type
    if (t === 'dedicace' && !mediaUrl) { setSigMsg('Enregistrez ou ajoutez votre vidéo'); return; }
    if (t === 'vip' && (!sigDate || !sigDetails.trim())) { setSigMsg('Indiquez la date et les infos de l\'événement'); return; }
    if (t === 'clip' && clipMode === 'presentiel' && !sigDate) { setSigMsg('Indiquez la date du tournage'); return; }
    if (t === 'clip' && clipMode === 'challenge' && !sigDetails.trim()) { setSigMsg('Décrivez le challenge à réaliser'); return; }

    // Récupérer le nom de l'artiste
    let artistName = artistEmail.split('@')[0];
    try {
      const aSnap = await getDocs(query(collection(db,'artists'), where('email','==',artistEmail)));
      if (!aSnap.empty) artistName = aSnap.docs[0].data().name || artistName;
    } catch {}

    // Sous-type pour "Dans son clip"
    const sousType = t === 'clip' ? clipMode : '';

    // 1. Notification PERSONNELLE au fan (mène à Profil → Mes signatures)
    await envoyerNotification({
      to: offreModal.userEmail || offreModal.userId,
      type: 'signature',
      text: `${artistName} vous a offert une signature : ${typeChoisi.label} ! Retrouvez-la dans votre profil.`,
      createdAt: new Date().toISOString(),    });
    // 2. Notification GÉNÉRALE
    await envoyerNotification({
      to: 'all', type: 'generale',
      text: `${artistName} offre "${typeChoisi.label}" à ${offreModal.userName}.`,
      createdAt: new Date().toISOString(),    });
    // 3. Publier dans le Mood UNIQUEMENT pour la dédicace vidéo (contenu visible)
    if (t === 'dedicace') {
      await addDoc(collection(db,'mots_artiste'), {
        artistEmail, artistName,
        texte: `offre une dédicace vidéo à ${offreModal.userName}.`,
        videoUrl: mediaType === 'video' ? mediaUrl : '',
        imageUrl: mediaType === 'image' ? mediaUrl : '',
        estSignature: true, typeSignature: t,
        statut: 'valide',
        createdAt: new Date().toISOString(),
      });
    }
    // 4. Enregistrer la signature (avec les infos spécifiques + statut pour le formulaire Spot)
    await addDoc(collection(db,'signatures'), {
      artistEmail, artistName,
      donateurId: offreModal.userId,
      donateurName: offreModal.userName,
      donateurEmail: offreModal.userEmail || '',
      type: t, label: typeChoisi.label,
      mediaUrl: t === 'dedicace' ? mediaUrl : '',
      mediaType: t === 'dedicace' ? mediaType : '',
      date: sigDate || '',
      details: sigDetails || '',
      sousType,
      // Signature Spot : en attente que le fan remplisse nom + slogan
      statutSpot: t === 'spot' ? 'en_attente_fan' : '',
      spotNom: '', spotSlogan: '',
      // Challenge : en attente que le fan réalise sa vidéo
      statutChallenge: (t === 'clip' && clipMode === 'challenge') ? 'a_faire' : '',
      createdAt: new Date().toISOString(),
    });
    setSent(true);
    setTimeout(() => {
      setSent(false); setOffreModal(null); setTypeChoisi(null);
      setMediaUrl(''); setSigMsg(''); setSigDate(''); setSigDetails(''); setClipMode('presentiel');
    }, 2000);
  };

  return (
    <div style={{ animation:'fadeUp .3s ease' }}>
      <h3 style={{ fontFamily:'serif', fontSize:18, fontWeight:800, marginBottom:8, color:C.text }}>Vos donateurs</h3>
      <p style={{ color:C.textSoft, fontSize:13, marginBottom:20 }}>
        Récompensez vos fans qui vous envoient des kiffements en leur offrant une signature exclusive.
      </p>

      {donateurs.length === 0 ? (
        <div style={{ background:C.card, border:'1px solid '+C.border, borderRadius:16, textAlign:'center', padding:40 }}>
          <p style={{ color:C.textSoft, fontSize:14 }}>Aucun kiffement reçu pour l'instant.</p>
        </div>
      ) : donateurs.map((d, i) => (
        <div key={i} style={{ background:C.card, border:'1px solid '+C.border, borderRadius:16, padding:20, marginBottom:12 }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            <div style={{ display:'flex', alignItems:'center', gap:12 }}>
              <div style={{ width:44, height:44, borderRadius:99, background:'linear-gradient(135deg,'+C.gold+',#f0a500)', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:800, color:'#1a2340', fontSize:18 }}>
                {d.userName[0]?.toUpperCase()}
              </div>
              <div>
                <p style={{ fontWeight:700, fontSize:14, margin:'0 0 2px', color:C.text }}>{d.userName}</p>
                <p style={{ color:C.gold, fontSize:12, margin:0 }}>{d.totalOscart} Oscart · {d.count} kiffement{d.count>1?'s':''}</p>
              </div>
            </div>
            <button onClick={() => setOffreModal(d)}
              style={{ padding:'8px 14px', borderRadius:99, border:'1px solid '+C.blue, background:'rgba(93,132,255,0.12)', color:C.blueLite, fontSize:12, fontWeight:700, cursor:'pointer', flexShrink:0 }}>
              Offrir une signature
            </button>
          </div>
          {/* Détail des kiffements envoyés par ce donateur (image + nombre) */}
          {KIFFEMENTS.some(k => d.byType?.[k.id]) && (
            <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginTop:12, paddingTop:12, borderTop:'1px solid '+C.border }}>
              {KIFFEMENTS.filter(k => d.byType?.[k.id]).map(k => (
                <div key={k.id} title={k.label} style={{ display:'flex', alignItems:'center', gap:5, padding:'4px 9px 4px 4px', borderRadius:99, background:'rgba(245,200,76,0.1)', border:'1px solid rgba(245,200,76,0.25)' }}>
                  <img src={k.image} alt={k.label} style={{ width:24, height:24, objectFit:'contain' }} />
                  <span style={{ color:C.gold, fontSize:12, fontWeight:800 }}>×{d.byType[k.id]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}

      {/* Modal offrir signature */}
      {offreModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:9990, display:'flex', alignItems:'flex-end', justifyContent:'center' }}
          onClick={() => !sent && !uploadingSig && (setOffreModal(null), setTypeChoisi(null), setMediaUrl(''), setSigMsg(''))}>
          <div style={{ background:C.card, borderRadius:'20px 20px 0 0', padding:'24px 20px 40px', width:'100%', maxWidth:480, maxHeight:'85vh', overflowY:'auto', border:'1px solid '+C.border, borderBottom:'none' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ width:40, height:4, borderRadius:99, background:'rgba(255,255,255,0.15)', margin:'0 auto 20px' }} />
            {sent ? (
              <div style={{ textAlign:'center', padding:20 }}>
                <p style={{ fontWeight:800, fontSize:16, color:C.text }}>Signature offerte à {offreModal.userName} !</p>
                <p style={{ color:C.textSoft, fontSize:13, marginTop:6 }}>Publiée dans Actu & Mood.</p>
              </div>
            ) : !typeChoisi ? (
              <>
                <p style={{ fontWeight:800, fontSize:17, color:C.text, marginBottom:4 }}>Offrir à {offreModal.userName}</p>
                <p style={{ color:C.textSoft, fontSize:13, marginBottom:20 }}>Choisissez ce que vous offrez. Vous ferez ensuite une photo ou vidéo pour l'annoncer.</p>
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
                  {SIGNATURES.map(s => (
                    <button key={s.id} onClick={() => { setTypeChoisi(s); setSigMsg(''); }}
                      style={{ padding:'14px 10px', borderRadius:14, border:`1px solid ${s.color}55`, background:`${s.color}18`, cursor:'pointer', textAlign:'center' }}>
                      <div style={{ marginBottom:6 }}><img src={s.image} alt={s.label} style={{ width:40, height:40, objectFit:'contain' }} /></div>
                      <p style={{ fontWeight:800, fontSize:12, color:C.text, margin:'0 0 2px' }}>{s.label}</p>
                      <p style={{ color:C.textSoft, fontSize:10, lineHeight:1.4, margin:0 }}>{s.desc}</p>
                    </button>
                  ))}
                </div>
                <button onClick={() => (setOffreModal(null), setMediaUrl(''))}
                  style={{ width:'100%', marginTop:16, padding:12, borderRadius:12, border:'1px solid '+C.border, background:'transparent', color:C.textSoft, fontSize:13, cursor:'pointer' }}>
                  Annuler
                </button>
              </>
            ) : (
              <>
                <p style={{ fontWeight:800, fontSize:17, color:C.text, marginBottom:4, display:'flex', alignItems:'center', gap:8 }}><img src={typeChoisi.image} alt="" style={{ width:24, height:24, objectFit:'contain' }} /> {typeChoisi.label}</p>
                <p style={{ color:C.textSoft, fontSize:13, marginBottom:16 }}>Pour <strong style={{ color:C.text }}>{offreModal.userName}</strong>.</p>

                {/* DÉDICACE VIDÉO → upload d'une vidéo */}
                {typeChoisi.id === 'dedicace' && (
                  <>
                    <p style={{ color:C.textSoft, fontSize:12, marginBottom:10 }}>Enregistrez ou ajoutez une vidéo où vous citez {offreModal.userName}.</p>
                    <label style={{ display:'block', padding:'20px', borderRadius:14, border:'2px dashed '+C.border, background:'rgba(255,255,255,0.04)', textAlign:'center', cursor:'pointer', marginBottom:14 }}>
                      {mediaUrl ? (
                        <video src={mediaUrl} controls playsInline style={{ width:'100%', borderRadius:10, maxHeight:200 }} />
                      ) : (
                        <span style={{ color:C.blueLite, fontSize:13, fontWeight:600 }}>{uploadingSig ? 'Upload en cours...' : 'Toucher pour ajouter votre vidéo'}</span>
                      )}
                      <input type="file" accept="video/*" style={{ display:'none' }}
                        onChange={e => e.target.files?.[0] && uploadSignature(e.target.files[0])} />
                    </label>
                  </>
                )}

                {/* SIGNATURE SPOT → l'artiste confirme, le fan remplira nom+slogan */}
                {typeChoisi.id === 'spot' && (
                  <div style={{ background:'rgba(245,200,76,0.08)', border:'1px solid rgba(245,200,76,0.3)', borderRadius:12, padding:'14px 16px', marginBottom:14 }}>
                    <p style={{ color:C.gold, fontSize:13, lineHeight:1.6, margin:0 }}>
                      Vous vous engagez à citer et chanter {offreModal.userName} dans une prochaine musique. Après validation, {offreModal.userName} recevra un formulaire pour vous indiquer le nom et le slogan à chanter.
                    </p>
                  </div>
                )}

                {/* ACCÈS VIP → date + infos événement */}
                {typeChoisi.id === 'vip' && (
                  <>
                    <label style={{ display:'block', color:C.textSoft, fontSize:12, fontWeight:700, marginBottom:6 }}>Date de l'événement</label>
                    <input className="art-inp" type="date" value={sigDate} onChange={e => setSigDate(e.target.value)} />
                    <label style={{ display:'block', color:C.textSoft, fontSize:12, fontWeight:700, marginBottom:6 }}>Infos (lieu, comment accéder...)</label>
                    <textarea className="art-inp" value={sigDetails} onChange={e => setSigDetails(e.target.value)}
                      placeholder="Ex : Concert au Palais de la Culture, présentez-vous à l'entrée VIP avec ce message."
                      style={{ minHeight:70, resize:'none' }} />
                  </>
                )}

                {/* DANS SON CLIP → présentiel (date) OU challenge (description) */}
                {typeChoisi.id === 'clip' && (
                  <>
                    <div style={{ display:'flex', gap:8, marginBottom:14 }}>
                      <button onClick={() => setClipMode('presentiel')}
                        style={{ flex:1, padding:'10px', borderRadius:10, border:`1px solid ${clipMode==='presentiel'?C.blue:C.border}`, background: clipMode==='presentiel'?'rgba(93,132,255,0.15)':'transparent', color: clipMode==='presentiel'?C.blueLite:C.textSoft, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                        Tournage en présentiel
                      </button>
                      <button onClick={() => setClipMode('challenge')}
                        style={{ flex:1, padding:'10px', borderRadius:10, border:`1px solid ${clipMode==='challenge'?C.blue:C.border}`, background: clipMode==='challenge'?'rgba(93,132,255,0.15)':'transparent', color: clipMode==='challenge'?C.blueLite:C.textSoft, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                        Challenge à réaliser
                      </button>
                    </div>
                    {clipMode === 'presentiel' ? (
                      <>
                        <label style={{ display:'block', color:C.textSoft, fontSize:12, fontWeight:700, marginBottom:6 }}>Date du tournage</label>
                        <input className="art-inp" type="date" value={sigDate} onChange={e => setSigDate(e.target.value)} />
                        <textarea className="art-inp" value={sigDetails} onChange={e => setSigDetails(e.target.value)}
                          placeholder="Lieu et précisions du tournage (optionnel)."
                          style={{ minHeight:60, resize:'none' }} />
                      </>
                    ) : (
                      <>
                        <label style={{ display:'block', color:C.textSoft, fontSize:12, fontWeight:700, marginBottom:6 }}>Décrivez le challenge à réaliser</label>
                        <textarea className="art-inp" value={sigDetails} onChange={e => setSigDetails(e.target.value)}
                          placeholder="Ex : Fais une vidéo sur ma chanson en reprenant ce pas de danse. Les meilleures seront dans mon clip !"
                          style={{ minHeight:80, resize:'none' }} />
                      </>
                    )}
                  </>
                )}

                {sigMsg && <p style={{ color: sigMsg.includes('prêt') ? C.success : C.alert, fontSize:12, margin:'0 0 12px' }}>{sigMsg}</p>}

                <button onClick={offrirSignature} disabled={uploadingSig}
                  style={{ width:'100%', padding:14, borderRadius:12, border:'none', background:'linear-gradient(135deg,'+C.blue+',#0050d0)', color:'#fff', fontWeight:800, fontSize:15, cursor:'pointer' }}>
                  {uploadingSig ? 'Envoi...' : 'Offrir cette signature'}
                </button>
                <button onClick={() => { setTypeChoisi(null); setMediaUrl(''); setSigMsg(''); setSigDate(''); setSigDetails(''); setClipMode('presentiel'); }}
                  style={{ width:'100%', marginTop:10, padding:12, borderRadius:12, border:'1px solid '+C.border, background:'transparent', color:C.textSoft, fontSize:13, cursor:'pointer' }}>
                  Retour
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// HOOK — charger une pub active aléatoire
// ─────────────────────────────────────────────
export function useActivePub() {
  const [pub, setPub] = useState<any>(null);
  useEffect(() => {
    getDocs(query(collection(db, 'pubs'), where('active','==',true)))
      .then(snap => {
        if (snap.empty) return;
        const list = snap.docs.map(d => ({id:d.id,...d.data()}));
        setPub(list[Math.floor(Math.random()*list.length)]);
      }).catch(()=>{});
  }, []);
  return pub;
}

// ─────────────────────────────────────────────
// PUB OVERLAY — 2 pubs en séquence
// Règle Doniel Zik : bouton Passer après 8s toujours
// Durée pub : 30s — si pas de clic Passer, pub suivante automatique
// ─────────────────────────────────────────────
export function PubOverlay({ trigger, onDone, silent }: { trigger: 'page'|'play'|'download'|'track'|'audio_during', onDone: () => void, silent?: boolean }) {
  const [pubs, setPubs] = useState<any[]>([]);
  const [pubIndex, setPubIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0); // secondes écoulées sur la pub courante
  const [dismissed, setDismissed] = useState(false);

  const PUB_DURATION = 30; // durée totale par pub
  const SKIP_AFTER = 5;    // bouton Passer disponible après 5s — règle Doniel Zik

  // Charger 2 pubs actives
  useEffect(() => {
    getDocs(query(collection(db, 'pubs'), where('active','==',true)))
      .then(snap => {
        if (snap.empty) { onDone(); return; }
        const list = snap.docs.map(d => ({id:d.id,...d.data()}));
        const shuffled = list.sort(() => Math.random() - 0.5);
        setPubs(shuffled.slice(0, 2));
      }).catch(() => onDone());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pub = pubs[pubIndex];

  // Compter la vue
  // Précharger l'image dès le montage
  useEffect(() => {
    if (!pub) return;
    if (pub.imageUrl) {
      const img = new Image();
      img.src = pub.imageUrl;
    }
    updateDoc(doc(db,'pubs',pub.id),{vues:(pub.vues||0)+1}).catch(()=>{});
    setElapsed(0); // reset chrono à chaque nouvelle pub
  }, [pub?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Chrono — 1 tick par seconde
  useEffect(() => {
    if (!pub || dismissed) return;
    if (elapsed >= PUB_DURATION) {
      // Pub terminée — passer à la suivante ou finir
      if (pubIndex < pubs.length - 1) {
        setPubIndex(i => i + 1);
      } else {
        onDone();
      }
      return;
    }
    const t = setTimeout(() => setElapsed(e => e + 1), 1000);
    return () => clearTimeout(t);
  }, [elapsed, pub, dismissed]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleClick = async () => {
    if (!pub) return;
    try { await updateDoc(doc(db,'pubs',pub.id),{clics:(pub.clics||0)+1}); } catch(e){}
    if (pub.lienType==='tel') window.location.href=`tel:${pub.lien}`;
    else if (pub.lienType==='whatsapp') window.open(`https://wa.me/${pub.lien.replace(/\D/g,'')}`, '_blank');
    else window.open(pub.lien, '_blank');
  };

  const handleSkip = () => {
    if (elapsed < SKIP_AFTER) return;
    if (pubIndex < pubs.length - 1) {
      setPubIndex(i => i + 1);
    } else {
      setDismissed(true);
      onDone();
    }
  };

  if (!pub || dismissed) return null;

  const canSkip = elapsed >= SKIP_AFTER;
  const isLastPub = pubIndex === pubs.length - 1;
  const remaining = PUB_DURATION - elapsed;

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.92)', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', padding:'0 16px' }}>
      <style>{`@keyframes pubIn{from{opacity:0;transform:scale(0.97)}to{opacity:1;transform:scale(1)}}`}</style>

      {/* Indicateur 1/2 · 2/2 */}
      {pubs.length > 1 && (
        <div style={{ display:'flex', gap:6, marginBottom:12, width:'100%', maxWidth:500 }}>
          {pubs.map((_,i) => (
            <div key={i} style={{ flex:1, height:3, borderRadius:99, background: i < pubIndex ? '#fff' : i === pubIndex ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.2)', position:'relative', overflow:'hidden' }}>
              {i === pubIndex && (
                <div style={{ position:'absolute', left:0, top:0, height:'100%', background:'#fff', width: (elapsed/PUB_DURATION*100)+'%', transition:'width 1s linear' }} />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Pub cliquable */}
      <div key={pubIndex} style={{ width:'100%', maxWidth:500, animation:'pubIn .3s ease', cursor:'pointer', position:'relative' }}
        onClick={handleClick}>
      {pub.imageUrl ? (
          pub.mediaType === 'video' ? (
            <video
              src={pub.imageUrl}
              autoPlay
              muted={silent || false}
              playsInline
              style={{ width:'100%', height:'75vh', display:'block', borderRadius:12, background:'#000', objectFit:'contain' }}
              onEnded={() => {
                if (pubIndex < pubs.length - 1) setPubIndex(i => i + 1);
                else onDone();
              }}
            />
          ) : (
            <img src={pub.imageUrl} alt={pub.titre||'Pub'} style={{ width:'100%', height:'75vh', objectFit:'contain', display:'block', borderRadius:12, background:'#000' }}
              onContextMenu={e => e.preventDefault()}
              draggable={false} />
          )
        ) : (
          <div style={{ width:'100%', height:240, borderRadius:12, background:'linear-gradient(135deg,#0d1535,#1a3a6e)', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <p style={{ color:'rgba(255,255,255,0.3)', fontSize:14 }}>Publicité</p>
          </div>
        )}

        {/* Overlay texte */}
        {(pub.titre||pub.sousTitre) && (
          <div style={{ position:'absolute', bottom:0, left:0, right:0, background:'linear-gradient(transparent,rgba(0,0,0,0.85))', padding:'32px 16px 14px', borderRadius:'0 0 12px 12px' }}>
            {pub.titre && <p style={{ color:'#fff', fontWeight:700, fontSize:15, margin:'0 0 3px' }}>{pub.titre}</p>}
            {pub.sousTitre && <p style={{ color:'rgba(255,255,255,0.7)', fontSize:12, margin:0 }}>{pub.sousTitre}</p>}
          </div>
        )}

        {/* Badge PUB */}
        <div style={{ position:'absolute', top:10, left:12, background:'transparent', border:'1px solid rgba(255,255,255,0.4)', borderRadius:4, padding:'2px 8px', display:'flex', gap:6, alignItems:'center' }}>
          <span style={{ color:'rgba(255,255,255,0.8)', fontSize:9, fontWeight:700, letterSpacing:1 }}>PUB</span>
          {pubs.length > 1 && <span style={{ color:'rgba(255,255,255,0.5)', fontSize:9 }}>{pubIndex+1}/{pubs.length}</span>}
        </div>

        {/* Bouton action */}
        {pub.lien && (
          <div style={{ position:'absolute', bottom:14, right:12 }}>
            <span style={{ background:'rgba(255,255,255,0.15)', border:'1px solid rgba(255,255,255,0.3)', borderRadius:8, padding:'5px 12px', color:'#fff', fontSize:12, fontWeight:700 }}>
              {pub.lienType==='tel'?'Appeler':pub.lienType==='whatsapp'?'WhatsApp':'Voir'}
            </span>
          </div>
        )}
      </div>

      {/* Grand bouton d'action — apparaît à la fin des 30 secondes */}
      {elapsed >= PUB_DURATION && pub.lien && (
        <div style={{ width:'100%', maxWidth:500, marginTop:12 }}>
          <button onClick={handleClick}
            style={{ width:'100%', padding:'18px', borderRadius:14, border:'none', background:'linear-gradient(135deg,#1a6bff,#0050d0)', color:'#fff', fontWeight:800, fontSize:17, cursor:'pointer', letterSpacing:0.5, boxShadow:'0 4px 20px rgba(30,111,255,0.5)', animation:'pubIn .4s ease' }}>
            {pub.btnLabel || (pub.lienType==='tel' ? 'Appeler maintenant' : pub.lienType==='whatsapp' ? 'Discuter maintenant' : 'Plus d\'infos')}
          </button>
        </div>
      )}

      {/* Bouton Passer / compteur */}
      <div style={{ marginTop:14, display:'flex', alignItems:'center', justifyContent:'space-between', width:'100%', maxWidth:500 }}>
        <span style={{ color:'rgba(255,255,255,0.35)', fontSize:11 }}>{remaining}s</span>
        {!canSkip ? (
          <div style={{ background:'rgba(255,255,255,0.08)', borderRadius:8, padding:'7px 16px' }}>
            <span style={{ color:'rgba(255,255,255,0.4)', fontSize:12 }}>Passer dans {SKIP_AFTER - elapsed}s</span>
          </div>
        ) : (
          <button onClick={handleSkip}
            style={{ background:'rgba(255,255,255,0.12)', border:'1px solid rgba(255,255,255,0.25)', borderRadius:8, padding:'8px 18px', color:'#fff', fontSize:13, fontWeight:700, cursor:'pointer' }}>
            {isLastPub ? 'Ignorer et continuer' : 'Passer ›'}
          </button>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// PUB BANNER — DÉSACTIVÉ (plus de pub ouverture/inactivité)
// ─────────────────────────────────────────────
export function PubBanner() {
  return null;
}
