<p align="center">
  <img src="assets/edge-deck-mark.png" alt="" width="76" height="76">
</p>

<h1 align="center">Edge Deck</h1>

<p align="center">
  Un tableau de bord tactile pour le CORSAIR XENEON Edge.<br>
  Pilote tes écrans, ton PC, Home Assistant et tes médias au même endroit.
</p>

<p align="center">
  <a href="https://github.com/PierreChrd/xeneon-edge-deck/releases/latest"><img src="https://img.shields.io/github/v/release/PierreChrd/xeneon-edge-deck?label=Release&amp;color=bd6848" alt="Dernière release stable"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011-2563eb" alt="Windows 10 et 11">
  <img src="https://img.shields.io/badge/Electron-42-20232a?logo=electron&amp;logoColor=9feaf9" alt="Electron 42">
  <img src="https://img.shields.io/badge/PowerShell-5.1-2563eb" alt="Windows PowerShell 5.1">
  <img src="https://img.shields.io/badge/Home%20Assistant-REST-03a9f4?logo=homeassistant&amp;logoColor=white" alt="Home Assistant REST">
  <img src="https://img.shields.io/badge/DDC%2FCI-Luminosit%C3%A9-6d5cb1" alt="Luminosité DDC/CI">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Licence-MIT-2e8b57" alt="Licence MIT"></a>
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#les-%C3%A9crans">Écrans</a> ·
  <a href="#lecture-multim%C3%A9dia">Multimédia</a> ·
  <a href="#donn%C3%A9es-locales">Données locales</a> ·
  <a href="#d%C3%A9veloppement">Développement</a>
</p>

Edge Deck utilise deux fenêtres. **Studio** sert à composer tes scènes et à prévisualiser leur disposition. La **sortie tactile** s’ouvre en plein écran sur le moniteur choisi et reste accessible quand Studio est masqué.

## Démo vidéo

[![Regarder la vidéo de présentation d’Edge Deck](docs/media/edge-deck-demo.png)](https://github.com/PierreChrd/xeneon-edge-deck/raw/refs/heads/main/docs/media/edge-deck-demo.mp4)

48 secondes pour découvrir Studio, Home Assistant, les réglages Windows, Cinéma et le calendrier. La vidéo utilise l’interface d’Edge Deck avec des données de démonstration.

## Installation

1. Télécharge et exécute l’installateur Windows depuis la [dernière release](https://github.com/PierreChrd/xeneon-edge-deck/releases/latest).
2. Dans **Studio → Configuration guidée**, sélectionne ton XENEON Edge et choisis tes préférences de démarrage. Tu peux connecter Home Assistant pendant l’assistant ou plus tard dans **Paramètres**.
3. Une fois l’écran mémorisé, **Afficher sur XENEON** ouvre directement le tableau de bord.

Le XENEON doit être activé comme écran dans Windows. Si le toucher agit sur un autre moniteur, associe-le au XENEON dans **Panneau de configuration → Paramètres du Tablet PC → Configurer**.

**Paramètres → Affichage** permet de choisir **Démarrer avec Windows**, **Démarrer en arrière-plan** et le côté de la barre tactile. La croix masque Studio dans la zone de notification. Le menu de l’icône Edge Deck permet de rouvrir Studio, de rafraîchir la sortie XENEON et de quitter l’application.

**Paramètres → Mises à jour** vérifie les versions stables du dépôt public GitHub à la demande ou au démarrage. La vérification ne requiert pas de compte GitHub.

## Les écrans

| Scène | Fonctionnalités |
| --- | --- |
| **Home** | Horloge à la seconde, météo, CPU et RAM, IP locale, raccourcis Home Assistant, arrêt différé du PC et luminosité des moniteurs. |
| **Home Assistant** | Tableau de bord par pièce avec les commandes, capteurs et réglages de lumière compatibles. |
| **Calendrier** | Vue hebdomadaire et navigation entre les semaines. |
| **Cinéma** | Titre, pochette et timeline selon la source, commandes de lecture, volume Windows, lumière et curseurs de luminosité pour tous les moniteurs détectés. |
| **Scènes personnalisées** | Widgets à composer dans Studio, ordre modifiable par glisser-déposer, icône ou PNG par scène. |

La barre verticale affiche la scène active. Tu peux aussi changer de scène par balayage horizontal. Le [profil JSON d’exemple](config/edge-deck-screens.json) documente les scènes et les widgets sans données propres à un appareil. Pour sauvegarder tes scènes, conserve une copie privée du fichier de configuration local.

### Centre de contrôle

Balaie vers le bas depuis la poignée en haut du XENEON ou touche **Contrôle** dans la barre latérale. Le panneau regroupe l’accès à Studio, la luminosité DDC/CI, le volume par sortie et le basculement audio vers un moniteur ou un casque détecté. Balaie le panneau vers le haut pour le refermer.

- **Luminosité** — active DDC/CI dans le menu physique de chaque moniteur compatible. Le câble, l’adaptateur et la station d’accueil doivent relayer les commandes.
- **Audio** — choisis la sortie Windows associée à un écran depuis sa carte si la détection automatique ne suffit pas.

### Home Assistant et PC

Dans **Paramètres → Home Assistant**, renseigne l’URL de ton instance et un jeton d’accès longue durée créé dans ton profil Home Assistant. Les réglages d’intensité et de couleur dépendent des capacités de chaque lumière.

Sur **Home**, deux raccourcis peuvent lancer des commandes PowerShell avec les droits de ta session Windows. **Arrêt du PC** planifie un arrêt et permet de l’annuler avant l’échéance.

## Lecture multimédia

| Source | Comportement |
| --- | --- |
| **Disney+ dans Brave ou Chrome** | Le connecteur peut afficher la saison, l’épisode, le titre et la pochette. La timeline et **Épisode suivant** s’activent quand le lecteur fournit les commandes correspondantes. |
| **Netflix, Plex Web et autres sites dans Brave ou Chrome** | Le connecteur peut lire le titre, l’état et la progression de la vidéo active. Les commandes avancées dépendent de la session multimédia publiée par le lecteur. |
| **VLC** | La session multimédia Windows peut fournir les commandes de base. L’interface Lua HTTP permet de récupérer plus d’informations et de contrôler la lecture en local. |
| **Autres lecteurs Windows** | Les commandes et les métadonnées dépendent de la session multimédia publiée par le lecteur. |

### Configurer Brave ou Chrome

1. Dans **Studio → Connecteur navigateur**, clique sur **Ouvrir le dossier du connecteur**.
2. Ouvre `brave://extensions` dans Brave ou `chrome://extensions` dans Chrome, active **Mode développeur**, puis **Charger l’extension non empaquetée**. Sélectionne le dossier ouvert par Edge Deck.
3. Dans Edge Deck, clique sur **Copier le code d’appairage**. Colle-le dans **Edge Deck Media Bridge** et clique sur **Associer ce navigateur**.
4. Recharge l’onglet vidéo. Sur Disney+, affiche une fois les commandes du lecteur si Cinéma attend encore les détails de l’épisode ou la durée.

Voir le [guide du connecteur](chrome-extension/README.md).

### Configurer VLC

Dans VLC, ouvre **Outils → Préférences → Afficher les paramètres → Tous → Interface → Interfaces principales** et active l’interface **Web**. Définis son mot de passe sous **Lua → Lua HTTP**, enregistre et redémarre VLC. Renseigne le même mot de passe dans **Edge Deck → Paramètres → Lecteur VLC**. Edge Deck contacte VLC sur `127.0.0.1:8080`. [Documentation VideoLAN](https://github.com/videolan/vlc/blob/master/share/lua/http/requests/README.txt)

## Données locales

| Emplacement | Contenu |
| --- | --- |
| `%APPDATA%\edge-deck\state.json` | Scènes, widgets, préférences Windows et paramètres des intégrations. Peut contenir le jeton Home Assistant, le mot de passe VLC et les commandes PowerShell. |
| `%APPDATA%\edge-deck\state.json.bak` | Dernière sauvegarde locale disponible. |
| `%APPDATA%\edge-deck\media-bridge-auth.json` | Identifiant de l’extension associée et empreinte de son jeton. |

Les identifiants Home Assistant et VLC sont stockés en clair dans la configuration locale. Garde `state.json`, ses sauvegardes et les exports complets hors du dépôt. Le connecteur Brave et Chrome transmet les métadonnées de lecture à Edge Deck via une liaison appairée limitée à `127.0.0.1`. Le code d’appairage expire après deux minutes et **Dissocier les navigateurs** révoque les appairages.

## Développement

Prérequis pour compiler sur Windows 10 ou 11 : **Node.js 22+**, **npm** et **Windows PowerShell 5.1**.

```powershell
npm ci
npm test
npm start
```

```powershell
npm run dist:win -- --publish never
```

L’installateur NSIS est généré dans `dist/`. Le dossier `dist/` et les données locales sont ignorés par Git.

Pour régénérer la vidéo à partir de l’interface et des données fictives, installe FFmpeg et rends-le accessible dans le `PATH`, puis exécute la commande suivante après `npm ci`.

```powershell
npx electron scripts/demo/render.cjs
```

| Fichier | Responsabilité |
| --- | --- |
| [main.cjs](main.cjs) et [preload.cjs](preload.cjs) | Fenêtres Electron, zone de notification, persistance et interface entre Studio et les fonctions Windows. |
| [app.js](app.js) et [deck-screens.js](deck-screens.js) | Éditeur de scènes, aperçu et tableaux de bord tactiles. |
| [ddc.ps1](ddc.ps1), [audio.ps1](audio.ps1) et [media.ps1](media.ps1) | Luminosité matérielle, sorties audio et sessions multimédia Windows. |
| [chrome-extension/](chrome-extension/) | Détection vidéo dans Brave et Chrome et appairage local. |

Pour signaler un problème, indique la version d’Edge Deck, ta version de Windows et les étapes pour le reproduire. Retire les jetons, adresses privées et identifiants de tes extraits avant de les joindre. [Signaler un problème](https://github.com/PierreChrd/xeneon-edge-deck/issues)

## Licence

Le code Edge Deck est publié sous [licence MIT](LICENSE). Les polices Archivo et IBM Plex Mono sont distribuées sous leurs propres licences SIL Open Font License. [Licences des polices](assets/fonts/)
