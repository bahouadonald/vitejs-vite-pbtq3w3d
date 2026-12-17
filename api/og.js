// api/og.js
// Sert une page HTML minimale avec des balises Open Graph propres à un
// contenu précis (titre, artiste, pochette), pour que WhatsApp/TikTok/
// Facebook/etc. affichent une vraie carte de partage au lieu de la carte
// générique du site. N'est jamais vu par un vrai visiteur humain : Vercel ne
// route ici que les requêtes des robots de partage (voir vercel.json), les
// navigateurs classiques reçoivent directement l'application normale.

export default async function handler(req, res) {
  try {
    const { type, id } = req.query;

    const PROJECT = process.env.FIREBASE_PROJECT_ID;
    const KEY = process.env.FIREBASE_API_KEY;
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

    const estEcoute = type === 'ecoute';
    const estArtiste = type === 'artiste';
    const champ = estEcoute ? 'publicLinkId' : (estArtiste ? 'slug' : 'qrId');
    const collectionId = estEcoute ? 'publicLinks' : (estArtiste ? 'artists' : 'qrcodes');
    const chemin = estEcoute ? 'ecoute' : (estArtiste ? 'artiste-bio' : 'fan');

    let titre = 'Doniel Zik';
    let description = "L'écosystème des créateurs africains. Musique, cinéma, humour, publicité.";
    let image = 'https://doniel.art/og-doniel-zik.jpg';
    // WhatsApp n'affiche pas les images trop lourdes : on demande à Cloudinary une version légère (JPG, 800 px max)
    const imageLegere = (u) => /res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(u) ? u.replace('/image/upload/', '/image/upload/c_limit,w_800,h_800,q_auto:good,f_jpg/') : u;
    // Contenu lisible par Google (page profil artiste) : bio complète + titres
    let corps = '';
    let jsonLd = null;
    const urlFinale = `https://doniel.art/${chemin}/${id || ''}`;

    if (id && PROJECT && KEY) {
      const reponse = await fetch(`${baseUrl}:runQuery?key=${KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId }],
            where: { fieldFilter: { field: { fieldPath: champ }, op: 'EQUAL', value: { stringValue: id } } },
            limit: 1,
          },
        }),
      });
      const resultats = await reponse.json();
      let docTrouve = (Array.isArray(resultats) ? resultats.find(r => r.document) : null)?.document;
      // Profil sans slug : l'adresse utilise l'identifiant de la fiche artiste
      if (!docTrouve && estArtiste) {
        const r2 = await fetch(`${baseUrl}/artists/${encodeURIComponent(id)}?key=${KEY}`);
        if (r2.ok) docTrouve = await r2.json();
      }
      if (docTrouve) {
        const f = docTrouve.fields || {};
        if (estArtiste) {
          const nom = f.bioFormulaire?.mapValue?.fields?.nom?.stringValue || f.artistName?.stringValue || '';
          const bioTexte = f.bioTexte?.stringValue || '';
          let cover = f.bioPhotoUrl?.stringValue || f.coverUrl?.stringValue || '';
          if (nom) titre = `${nom} | Doniel Zik`;
          if (bioTexte) description = bioTexte.split('\n').find(p => p.trim())?.slice(0, 200) || description;
          // Titres publiés de l'artiste
          const email = f.email?.stringValue || '';
          let titres = [];
          if (email) {
            const r3 = await fetch(`${baseUrl}:runQuery?key=${KEY}`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'decouvrir' }], where: { fieldFilter: { field: { fieldPath: 'artistEmail' }, op: 'EQUAL', value: { stringValue: email } } }, limit: 50 } }),
            });
            const lr = await r3.json();
            titres = (Array.isArray(lr) ? lr.filter(x => x.document) : []).map(x => x.document.fields || {})
              .filter(t => !t.masque?.booleanValue && t.publicLinkId?.stringValue)
              .map(t => ({ label: t.label?.stringValue || '', id: t.publicLinkId.stringValue, cover: t.coverUrl?.stringValue || '', categorie: t.categorie?.stringValue || '' }));
          }
          // Sans photo : la pochette d'un de ses titres
          if (!cover) cover = titres.find(t => t.cover)?.cover || '';
          if (cover) image = imageLegere(cover);
          // Sans bio : bio automatique construite à partir de ses titres
          let paragraphes = bioTexte ? bioTexte.split('\n').filter(p => p.trim()) : [];
          if (!paragraphes.length) {
            const n = nom || 'Cet artiste';
            const noms = titres.map(t => t.label).filter(Boolean);
            const cats = [...new Set(titres.map(t => t.categorie).filter(c => c && c !== 'autres'))].map(c => c.charAt(0).toUpperCase() + c.slice(1));
            const cites = noms.slice(0, 3).map(x => `« ${x} »`);
            const liste = cites.length > 1 ? cites.slice(0, -1).join(', ') + ' et ' + cites[cites.length - 1] : cites[0];
            paragraphes = [
              `${n} est artiste sur Doniel Zik, la plateforme qui rapproche les artistes de leur public.`,
              noms.length === 1 ? `On lui doit le titre ${liste}.` : noms.length > 1 ? `Son répertoire sur Doniel Zik compte ${noms.length} titres, dont ${liste}.` : '',
              cats.length ? `Univers musical : ${cats.join(', ')}.` : '',
              `Écoutez et téléchargez la musique de ${n} sur Doniel Zik.`,
            ].filter(Boolean);
            description = paragraphes.slice(0, 2).join(' ').slice(0, 200);
          }
          const e2 = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          corps = `<h1>${e2(nom || 'Artiste')}</h1>`
            + paragraphes.map(p => `<p>${e2(p)}</p>`).join('')
            + (titres.length ? `<h2>Titres de ${e2(nom)}</h2><ul>${titres.map(t => `<li><a href="https://doniel.art/ecoute/${e2(t.id)}">${e2(t.label)}</a></li>`).join('')}</ul>` : '');
          jsonLd = {
            '@context': 'https://schema.org', '@type': 'MusicGroup', name: nom || 'Artiste', url: urlFinale,
            image, description,
            track: titres.slice(0, 20).map(t => ({ '@type': 'MusicRecording', name: t.label, url: `https://doniel.art/ecoute/${t.id}` })),
          };
        } else {
          const label = f.label?.stringValue || '';
          const artist = f.artist?.stringValue || '';
          const cover = f.coverUrl?.stringValue || '';
          if (label) titre = artist ? `${label} — ${artist} | Doniel Zik` : `${label} | Doniel Zik`;
          if (label) description = artist
            ? `Écoutez et téléchargez "${label}" de ${artist} sur Doniel Zik.`
            : `Écoutez et téléchargez "${label}" sur Doniel Zik.`;
          if (cover) image = imageLegere(cover);
          if (label) {
            const e3 = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            // Liens vers la page de l'artiste et ses autres titres : Google suit ces liens
            const email = f.artistEmail?.stringValue || '';
            let lienArtiste = '', autres = [];
            if (email) {
              try {
                const [ra, rt] = await Promise.all([
                  fetch(`${baseUrl}:runQuery?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'artists' }], where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: email } } }, limit: 1 } }) }).then(r => r.json()),
                  fetch(`${baseUrl}:runQuery?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'decouvrir' }], where: { fieldFilter: { field: { fieldPath: 'artistEmail' }, op: 'EQUAL', value: { stringValue: email } } }, limit: 50 } }) }).then(r => r.json()),
                ]);
                const da = (Array.isArray(ra) ? ra.find(x => x.document) : null)?.document;
                if (da) lienArtiste = `https://doniel.art/artiste-bio/${da.fields?.slug?.stringValue || (da.name || '').split('/').pop()}`;
                autres = (Array.isArray(rt) ? rt.filter(x => x.document) : []).map(x => x.document.fields || {})
                  .filter(t => !t.masque?.booleanValue && t.publicLinkId?.stringValue && t.publicLinkId.stringValue !== id)
                  .map(t => ({ label: t.label?.stringValue || '', id: t.publicLinkId.stringValue })).filter(t => t.label);
              } catch (e) { /* les liens sont un plus */ }
            }
            corps = `<h1>${e3(label)}</h1>`
              + (artist ? `<p>Un titre de ${lienArtiste ? `<a href="${e3(lienArtiste)}">${e3(artist)}</a>` : e3(artist)}, disponible sur Doniel Zik.</p>` : '')
              + `<p>${e3(description)}</p>`
              + (lienArtiste ? `<p><a href="${e3(lienArtiste)}">Découvrir ${e3(artist || "l'artiste")} : biographie et tous ses titres</a></p>` : '')
              + (autres.length ? `<h2>Autres titres${artist ? ' de ' + e3(artist) : ''}</h2><ul>${autres.slice(0, 20).map(t => `<li><a href="https://doniel.art/ecoute/${e3(t.id)}">${e3(t.label)}</a></li>`).join('')}</ul>` : '')
              + `<p><a href="https://doniel.art/decouvrir">Découvrir d'autres artistes sur Doniel Zik</a></p>`;
            jsonLd = { '@context': 'https://schema.org', '@type': 'MusicRecording', name: label, url: urlFinale, image,
              ...(artist ? { byArtist: { '@type': 'MusicGroup', name: artist, ...(lienArtiste ? { url: lienArtiste } : {}) } } : {}) };
          }
        }
      }
    }

    const echapper = (s) => String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate');
    res.status(200).send(`<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8" />
<title>${echapper(titre)}</title>
<meta name="description" content="${echapper(description)}" />
<meta property="og:title" content="${echapper(titre)}" />
<meta property="og:description" content="${echapper(description)}" />
<meta property="og:image" content="${echapper(image)}" />
<meta property="og:image:secure_url" content="${echapper(image)}" />
<meta property="og:image:alt" content="${echapper(titre)}" />
<meta property="og:url" content="${echapper(urlFinale)}" />
<meta property="og:type" content="${estArtiste ? 'profile' : 'music.song'}" />
<meta property="og:site_name" content="Doniel Zik" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${echapper(titre)}" />
<meta name="twitter:description" content="${echapper(description)}" />
<meta name="twitter:image" content="${echapper(image)}" />
<link rel="canonical" href="${echapper(urlFinale)}" />
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
${corps}
<p><a href="${echapper(urlFinale)}">${echapper(titre)}</a></p>
</body>
</html>`);
  } catch (e) {
    res.status(500).send('Erreur');
  }
}
