# Implémentation du Suivi du Temps de Lecture

## Vue d'ensemble
Le système de suivi du temps de lecture des chapitres a été implémenté pour tracker automatiquement le temps qu'un utilisateur passe à lire le contenu de chaque chapitre.

## Modifications apportées

### 1. **src/components/course/CourseHeader.tsx**
- Ajout des propriétés de suivi du temps au composant `CourseHeader`
- Affichage d'un compteur de temps formaté en haut de la page du cours
- Boutons pour contrôler le timer: 
  - Play (Démarrer)
  - Pause (Mettre en pause)
  - Resume (Reprendre)
- Le compteur affiche le temps au format lisible (ex: "5min 23s", "2h 15min", etc.)

### 2. **src/pages/Cours.tsx**
- Import du hook `useTimeTracking` depuis `@/hooks/useTimeTracking`
- Import du composant `CourseHeader`
- Initialisation du hook `useTimeTracking` avec:
  - `contentType: "chapter"` (type de contenu)
  - `contentId: activeChapter?.id` (ID du chapitre actif)
  - `autoStart: viewMode === "content"` (démarre automatiquement en mode contenu)
  - `enabled: viewMode === "content" && !!activeChapter` (activé uniquement en mode contenu)
- Passage des propriétés de timing au composant `CourseHeader`:
  - `elapsedTime`: temps écoulé en secondes
  - `formattedTime`: temps formaté pour l'affichage
  - `isRunning`: état du timer
  - `isPaused`: état de pause
  - Callbacks: `onStartTimer`, `onPauseTimer`, `onResumeTimer`

### 3. **src/components/course/ChapterGrid.tsx** (Déjà implémenté)
- Affichage du temps passé pour chaque chapitre dans la grille
- Utilisation du hook `useChaptersTimes` pour récupérer les temps de tous les chapitres
- Affichage avec icône d'horloge: "Temps : 5min 23s"
- Support pour Histoire et Géographie (séparation par sections)

## Fonctionnalités

### Compteur de temps en page de cours
- **Localisation**: En haut de la page du cours, à côté du bouton "Télécharger PDF"
- **Affichage**: Format lisible (ex: "5min 23s", "2h 15min 45s")
- **Contrôles**:
  - Bouton Play: Démarre le compteur
  - Bouton Pause: Met en pause le compteur
  - Bouton Resume: Reprend le compteur depuis la pause
- **Auto-start**: Démarre automatiquement quand on entre dans la page du cours
- **Sauvegarde**: Enregistre le temps dans la base de données Supabase tous les 30 secondes
- **Nettoyage**: Sauvegarde final quand on quitte la page

### Affichage du temps dans la liste des chapitres
- **Localisation**: À côté de chaque chapitre dans la grille
- **Affichage**: Seulement si du temps a été passé (> 0 secondes)
- **Format**: "Temps : 5min 23s"
- **Icône**: Horloge (Clock) pour faciliter l'identification
- **Mise à jour**: En temps réel quand on revient à la liste des chapitres

## Schéma de base de données utilisé
La fonction RPC `upsert_time_tracking` est utilisée pour:
- Récupérer le temps existant pour un chapitre
- Ajouter le temps passé en session
- Persister les changements dans la table `time_tracking`

### Table `time_tracking`
```
Colonnes:
- user_id (UUID)
- content_type (enum: chapter, quiz, exercise)
- content_id (STRING)
- chapter_id (UUID, nullable)
- time_spent_seconds (INTEGER)
- updated_at (TIMESTAMP)
```

## Flux d'utilisation

1. **Utilisateur entre dans un chapitre**:
   - Le hook `useTimeTracking` se initialise
   - Récupère le temps précédent passé sur ce chapitre
   - Démarre automatiquement le compteur

2. **Pendant la lecture**:
   - Le compteur incrémente chaque seconde
   - Chaque 30 secondes, le temps est enregistré en BDD
   - L'utilisateur peut mettre en pause/reprendre le compteur

3. **Utilisateur quitte le chapitre**:
   - Le temps restant est enregistré en BDD
   - Quand revenant à la liste des chapitres, le temps accumulé s'affiche

## Points importants

- **Stockage persistant**: Les données sont enregistrées en base de données Supabase
- **Synchronisation**: Le temps initial est récupéré quand le hook initialise
- **Gestion d'erreurs**: Des try-catch sont en place pour les appels à Supabase
- **Performance**: Les intervals sont correctement nettoyés lors du unmount
- **Sauvegarde au départ**: Utilise `keepalive` pour essayer de persister au dernier moment
