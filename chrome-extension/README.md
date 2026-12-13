# Edge Deck Media Bridge

Brave et Chrome ne partagent pas toujours la durée, la position et l’image d’une vidéo avec Windows. Ce petit connecteur lit ces valeurs dans l’élément vidéo de l’onglet actif et les transmet à Edge Deck sur `127.0.0.1`. Aucune donnée n’est envoyée à un service distant.

## Installation

1. Ouvre `brave://extensions` dans Brave ou `chrome://extensions` dans Chrome.
2. Active **Mode développeur**.
3. Choisis **Charger l’extension non empaquetée**.
4. Sélectionne le dossier ouvert par **Ouvrir le dossier du connecteur** dans Edge Deck. Depuis le code source, choisis `chrome-extension`.

L’extension a besoin d’un accès aux sites web pour lire les métadonnées de la vidéo active. Elle ne transmet que le titre, la source, l’état, la position, la durée et l’image associée à la vidéo présente dans l’onglet actif. L’échange avec Edge Deck reste sur cet ordinateur.

VLC continue d’utiliser les informations multimédias Windows sans extension.

Sur Disney+, le bouton **Suivant** de la vue Cinéma est actif si le lecteur web propose un épisode suivant dans l’onglet actif. Dans l’application Windows, **Ouvrir le dossier du connecteur** permet de retrouver le dossier à charger dans ton navigateur.

Pour afficher le numéro de saison, le numéro d’épisode et le titre dans Cinéma, charge ou actualise le connecteur, puis recharge Disney+. Après le démarrage de la vidéo, affiche les commandes du lecteur si elles sont masquées. Le connecteur lit les détails quand Disney+ les affiche et les conserve pendant cet épisode. Certains lecteurs ou contenus peuvent n’afficher que le titre principal.

Cinéma essaie les images proposées par le lecteur et la fiche du titre. Une fois validée, la couverture est conservée sur le PC pour les épisodes suivants. Si aucune image n’est encore connue sur Disney+, ouvre la fiche de la série ou du film et lance la lecture dans le même onglet.

Sur Netflix, le connecteur utilise les titres et numéros visibles dans le lecteur. La pochette de la fiche publique Netflix est demandée sans cookies. La dernière image valide reste disponible dans le cache local.

Dans Cinéma, fais apparaître une fois la barre de progression du lecteur Disney+ pour initialiser la durée. Le curseur et les boutons ±10 s pilotent ensuite l’onglet actif. Si le lecteur ne confirme pas un déplacement, affiche de nouveau ses commandes avant de réessayer.

Après une mise à jour Edge Deck, clique sur **Recharger** dans la carte du connecteur sur la page des extensions du navigateur, puis recharge l’onglet vidéo. Edge Deck reprend la progression au changement d’épisode lorsque Disney+ fournit la durée ou la barre de lecture.

## Appairer le connecteur

1. Dans Edge Deck, ouvre **Connecteur navigateur** et clique sur **Copier le code d’appairage**.
2. Dans Brave ou Chrome, ouvre **Edge Deck Media Bridge** dans le menu des extensions. Colle le code puis clique sur **Associer ce navigateur**.
3. Recharge l’onglet vidéo.

Le code expire après deux minutes. L’identifiant permanent reste dans le stockage local privé du connecteur. Edge Deck conserve son empreinte. Les appairages Brave et Chrome sont indépendants. **Dissocier les navigateurs** coupe l’accès immédiatement.
