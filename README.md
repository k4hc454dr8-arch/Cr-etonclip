# Mélodie Studio

Crée des clips musicaux depuis ton téléphone : ta musique (ou une musique créée par l'IA), tes photos et vidéos (ou des images créées par l'IA), un style, puis un clip vertical prêt à partager.

## Tests

Chaque erreur déjà trouvée a son test, dans le dossier `tests`. GitHub les lance tout seul à chaque changement : si une erreur revient, une croix rouge apparaît avec son numéro. `tests/lancer.sh` fait tourner le vrai serveur sur une base d'essai.

## Où vont tes fichiers

- Tes projets et tes clips sont gardés sur ton téléphone.
- Pour fabriquer un clip en étant connecté, ta musique, tes photos et tes vidéos sont envoyées sur le serveur de Mélodie (Supabase). Elles y restent 7 jours au plus, ou jusqu'à ce que tu supprimes le projet ou ton compte, à des adresses longues et impossibles à deviner, mais ouvertes à toute personne qui a le lien.
- Quand tu utilises une fonction IA, ce qu'elle doit traiter (photo, extrait de musique ou texte) est envoyé au service qui fait le travail : Runway, ElevenLabs, Cloudflare, OpenAI ou Claude.

En ligne : https://k4hc454dr8-arch.github.io/Cr-etonclip/
