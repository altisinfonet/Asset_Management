import type { Catalogue } from './en';

/**
 * The phone's French catalogue (fr), step 2 of docs/INTERNATIONAL-PLAN.md (plan decision 37): a first draft, shown as
 * beta until a native speaker has reviewed it. The English shape (./en); a missing text falls back to English.
 * Terms: docs/translations/glossary-fr.md. Placeholders and plural forms (_one for 0 and 1, _many, _other):
 * docs/engineering/translations-mobile.md.
 *
 * Cast, not annotated: `Catalogue` is the English shape, which has no `_many` keys, and French needs them (CLDR).
 * fr.test.ts checks instead that every key is English's (or a French plural form of one) and keeps its placeholders.
 */
export const fr = {
  common: {
    back: 'Retour',
    done: 'Terminé',
    cancel: 'Annuler',
    retry: 'Réessayer',
    retryNow: 'Réessayer maintenant',
    change: 'Modifier',
    keep: 'Conserver',
    discard: 'Abandonner',
    signOut: 'Se déconnecter',
    signOutUnsent: {
      title: 'Se déconnecter ?',
      body_one:
        "{count} action n'a pas encore été envoyée. La déconnexion la supprimera de ce téléphone.",
      body_many:
        "{count} d'actions n'ont pas encore été envoyées. La déconnexion les supprimera de ce téléphone.",
      body_other:
        "{count} actions n'ont pas encore été envoyées. La déconnexion les supprimera de ce téléphone.",
      confirm: 'Se déconnecter quand même',
    },
    openSettings: 'Ouvrir les réglages',
    openQueue: "Ouvrir la file d'attente",
    dateTime: '{date} à {time}',
    offline: {
      title: 'Serveur injoignable',
      body: "Enregistré sur ce téléphone ; l'envoi aura lieu au retour de la connexion. Rien n'est appliqué deux fois.",
    },
  },
  app: {
    tabs: {
      home: 'Accueil',
      assets: 'Équipements',
      scan: 'Scanner',
      loaners: 'Prêts',
      me: 'Moi',
    },
    launch: {
      loading: '{name}, chargement',
    },
    loading: 'Chargement',
    switching: {
      title: "Changement d'organisation",
    },
    update: {
      available: {
        title: 'Une version plus récente est disponible',
        body: 'La version {latest} est disponible ; ce téléphone a la version {current}.',
        bodyExpoGo:
          'La version {latest} est disponible ; ce téléphone a la version {current}. Chargez la version plus récente du projet dans Expo Go.',
        update: 'Mettre à jour',
        notNow: 'Plus tard',
        notNowHint: "Masque ce message jusqu'à la sortie d'une version plus récente que {latest}",
      },
    },
  },
  auth: {
    fields: {
      email: 'E-mail',
      password: 'Mot de passe',
      recoveryCode: 'Code de récupération',
    },
    signIn: {
      title: 'Connexion',
      toServer: 'Connexion à {server}',
      submit: 'Se connecter',
      or: 'ou',
      withProvider: 'Se connecter avec {provider}',
      withProviderHint:
        'Ouvre {provider} dans une fenêtre de navigateur sécurisée. Connectez-vous là-bas, puis vous revenez ici.',
      organisation: {
        title: 'Choisissez votre organisation',
        body: 'Cette adresse e-mail appartient à plusieurs organisations.',
      },
      code: {
        title: 'Vérification en deux étapes',
        recoveryHint:
          "Un des codes que vous avez enregistrés en activant la vérification en deux étapes. Chacun ne fonctionne qu'une fois.",
        verify: 'Vérifier',
        totpLabel: 'Code à 6 chiffres',
        totpHint:
          "Fourni par votre application d'authentification. Il est envoyé dès que les six chiffres sont saisis.",
        checking: 'Vérification du code…',
        useTotp: 'Utiliser plutôt le code à 6 chiffres',
        useRecovery: 'Utiliser un code de récupération',
        startAgain: "Ce n'est pas vous ? Recommencer",
        providerAccount: 'Votre compte {provider}',
      },
    },
    problems: {
      generic: "Une erreur s'est produite. Réessayez.",
      network: 'Aucune connexion au serveur. Vérifiez le réseau et réessayez.',
      updateRequired:
        "Ce serveur exige une version plus récente de l'application. Mettez-la à jour, puis connectez-vous.",
      invalidCredentials: "L'e-mail ou le mot de passe est incorrect.",
      tooManyAttemptsIn: 'Trop de tentatives. Réessayez dans {minutes} min.',
      tooManyAttemptsLater: 'Trop de tentatives. Réessayez plus tard.',
      invalidCode: "Ce code n'est pas correct ou a déjà été utilisé. Saisissez le code actuel.",
      expired: 'La connexion a pris trop de temps. Recommencez.',
      providerRefused:
        'La connexion a été refusée là-bas. Réessayez, ou connectez-vous avec votre e-mail et votre mot de passe.',
      invalidClient: "Ce serveur n'accepte pas cette application. Vérifiez l'adresse du serveur.",
      tenantInactive: "Cet espace de travail n'est pas actif. Contactez votre administrateur.",
      failed: 'Échec de la connexion. Réessayez.',
    },
    errors: {
      noConnection: 'Aucune connexion au serveur.',
      updateRequired: "Ce serveur exige une version plus récente de l'application.",
      sessionChanged: 'Ce téléphone est maintenant connecté à une autre organisation.',
      signedOut: 'Non connecté.',
      startAgain: 'Recommencez la connexion.',
      unexpected: "Le serveur a répondu d'une façon que cette application ne reconnaît pas.",
      serverAnswered: 'Le serveur a répondu {status}.',
    },
    notices: {
      revoked:
        'Vous avez été déconnecté de ce téléphone (la connexion a été interrompue, par exemple depuis la page Sécurité). Connectez-vous à nouveau.',
      expired: 'Votre connexion sur ce téléphone a expiré. Connectez-vous à nouveau.',
      reused:
        'Pour votre sécurité, ce téléphone a été déconnecté (un jeton de connexion a été utilisé deux fois). Connectez-vous à nouveau.',
    },
    updateRequired: {
      title: 'Mise à jour requise',
      body: "Le serveur de votre organisation exige une version plus récente d'Axemtra.",
      needed:
        'Ce téléphone a la version {appVersion}. Le serveur exige la version {minVersion} ou plus récente.',
      neededNoMinimum: "Ce téléphone a la version {appVersion}, que le serveur n'accepte plus.",
      queueTitle: "Rien n'est perdu",
      queueBody_one:
        '{count} action est conservée sur ce téléphone et sera envoyée après la mise à jour.',
      queueBody_many:
        "{count} d'actions sont conservées sur ce téléphone et seront envoyées après la mise à jour.",
      queueBody_other:
        '{count} actions sont conservées sur ce téléphone et seront envoyées après la mise à jour.',
      update: "Mettre à jour l'application",
      updateHint: "Ouvre la page de l'application dans la boutique",
      howTitle: "Mettre à jour l'application",
      expoGo:
        "Cette application s'exécute dans Expo Go. Demandez la version plus récente du projet, puis fermez complètement Expo Go et rouvrez le projet (ou secouez le téléphone et choisissez Reload).",
      store:
        "Installez la version plus récente depuis l'endroit où vous avez obtenu l'application (l'App Store, Google Play ou votre organisation), puis rouvrez-la.",
      checkAgain: 'Vérifier à nouveau',
      checkAgainHint: "Demande à nouveau au serveur quelle version de l'application il exige",
    },
    workspaceInactive: {
      title: "Cet espace de travail n'est pas actif",
      body: 'Contactez votre administrateur.',
    },
  },
  me: {
    title: 'Moi',
    signedIn: 'Connecté',
    thisOrganisation: 'cette organisation',
    close: 'Fermer',
    organisation: {
      title: 'Organisation',
      switch: 'Changer',
      switchHint: 'Affiche vos autres organisations',
    },
    push: {
      title: 'Notifications sur ce téléphone',
      explain:
        "Recevez une notification sur ce téléphone pour ce qui vous attend bientôt : un bien qui vous est attribué, un prêt à rendre ou en retard, un fichier bloqué. Choisissez lesquelles dans Paramètres des notifications sur le web (la colonne Téléphone). Désactivé tant que vous ne l'activez pas ; le téléphone demande alors son autorisation.",
      channel: 'Axemtra',
      on: 'Activé. Vous pouvez le désactiver ici à tout moment.',
      denied:
        "Les notifications d'Axemtra sont bloquées dans les réglages de ce téléphone. Autorisez-les, puis réactivez cette option.",
      failed: "Impossible d'activer les notifications. Vérifiez la connexion et réessayez.",
      unsupported: {
        expoGo:
          "Indisponible dans Expo Go sur Android. Les notifications fonctionnent dans l'application de la boutique.",
        noProject: "Indisponible dans cette version de test de l'application.",
        platform: 'Disponible uniquement sur un téléphone.',
      },
    },
    timeZone: {
      title: 'Fuseau horaire',
      openHint: 'Ouvre Fuseau horaire',
      closeHint: 'Ferme Fuseau horaire',
      sameAsOrganisation: "Identique à l'organisation ({zone})",
      intro:
        "Façon dont les heures s'affichent pour vous, ici, dans l'application web et dans vos e-mails. Les échéances et « aujourd'hui » suivent le fuseau horaire de l'organisation.",
      searchLabel: 'Rechercher un fuseau horaire',
      searchPlaceholder: 'Ville, région ou décalage UTC',
      none: 'Aucun fuseau horaire ne correspond.',
      more: '{count} de plus : saisissez davantage du nom.',
      saveFailed: "Échec de l'enregistrement. Réessayez.",
      problems: {
        offline: 'Aucune connexion au serveur. Changer de fuseau horaire nécessite une connexion.',
        failed: "Échec de l'enregistrement du fuseau horaire. Réessayez.",
      },
    },
    devServer: 'Serveur (développement)',
    twoStep: {
      title: 'Vérification en deux étapes',
      on: 'Activée',
      off: "Désactivée (activez-la dans l'application web)",
    },
    scanTimings: {
      title: 'Durées de scan',
      none: "Aucun scan pour l'instant",
    },
    appearance: {
      title: 'Apparence',
      theme: 'Thème',
      themes: {
        system: 'Système',
        light: 'Clair',
        dark: 'Sombre',
      },
      accent: "Couleur d'accentuation",
      accents: {
        violetPink: 'Violet-rose',
        teal: 'Sarcelle',
        blue: 'Bleu',
        orange: 'Orange',
        green: 'Vert',
        rose: 'Rose',
        purple: 'Pourpre',
        graphite: 'Graphite',
      },
      note: 'Conservé sur ce téléphone. Les couleurs de statut ne changent pas.',
    },
    about: {
      version: "Version de l'application",
      updateRequired: 'Mise à jour requise',
      available: '{version} disponible',
      privacy: {
        title: 'Politique de confidentialité',
        notPublished: 'Pas encore publiée',
        hint: 'Ouvre la politique de confidentialité dans le navigateur',
      },
      help: {
        title: 'Aide et assistance',
        contactTeam: "Contacter l'équipe Axemtra",
        askAdministrator: "Demander à l'administrateur de votre organisation",
        openHint: 'Ouvre Aide et assistance',
        openBrowserHint: "Ouvre la page d'assistance dans le navigateur",
      },
      deleteInfo: {
        title: 'Suppression de votre compte',
        subtitle: 'Ce qui est supprimé, ce qui est conservé, combien de temps cela prend',
        hint: 'Ouvre la page sur la suppression de compte dans le navigateur',
      },
    },
    lostPhone:
      "Vous avez perdu ce téléphone ? Déconnectez-le depuis l'application web : ouvrez le menu sous votre nom et choisissez Sécurité.",
    queued: {
      title_one: "{count} action en attente d'envoi",
      title_many: "{count} d'actions en attente d'envoi",
      title_other: "{count} actions en attente d'envoi",
    },
    switchOrganisation: {
      title: "Changer d'organisation",
      closeHint: "Ferme Changer d'organisation",
      inCurrent: 'Vous êtes dans {name}. Vos autres organisations :',
      others: 'Vos autres organisations :',
      blocked:
        "Envoyez-les d'abord (Réessayer maintenant dans la file d'attente, ou abandonnez celles qui ont échoué), puis changez d'organisation. Une action n'est jamais envoyée qu'à l'organisation dans laquelle elle a été effectuée.",
      asksForCode: "Demande votre code d'authentification",
      chooseHint: 'Choisit {name}',
      willClear:
        "Ce téléphone se connecte à {target}. Ce qu'il affiche et conserve de {current} (les durées de scan, les compteurs de l'accueil, l'inventaire en cours) est effacé ; rien n'est perdu sur le serveur.",
      verifyFor: 'Vérifier pour {name} avec',
      authenticatorCode: "Code d'authentification",
      recoveryCode: 'Code de récupération',
      codeLabel: "Code d'authentification",
      codeHint: 'Le code de votre connexion à {name}',
      enterCode: 'Saisissez le code.',
      confirm: 'Passer à {name}',
      problems: {
        offline: "Aucune connexion au serveur. Changer d'organisation nécessite une connexion.",
        notFound: "Cette organisation n'est plus disponible pour vous.",
        conflict: 'Vous êtes déjà connecté à cette organisation.',
        failed: 'Échec du changement. Réessayez.',
        queueNotEmpty: "Envoyez d'abord les actions en attente, puis changez d'organisation.",
      },
    },
    deleteAccount: {
      title: 'Supprimer mon compte',
      subtitle: 'Votre compte dans {organisation} et vos données personnelles',
      openHint: 'Ouvre Supprimer mon compte',
      closeHint: 'Ferme Supprimer mon compte',
      loading: 'Chargement de ce qui serait supprimé…',
      switchedOff:
        'Votre compte dans {organisation} est désactivé immédiatement ; vos données personnelles sont effacées quelques jours plus tard.',
      keep: 'Conserver mon compte',
      howItWorks: 'Comment fonctionne la suppression de compte',
      done: {
        title: 'Votre compte est en cours de suppression',
        body: "Vous êtes déconnecté partout. Vos données personnelles seront effacées le {date}. D'ici là, vous pouvez annuler avec le lien de l'e-mail que nous vous avons envoyé.",
        fewDays: 'dans quelques jours',
        others_one:
          'Nous vous avons aussi envoyé par e-mail un lien pour confirmer la suppression de votre compte dans {count} autre organisation.',
        others_many:
          "Nous vous avons aussi envoyé par e-mail des liens pour confirmer la suppression de vos comptes dans {count} d'autres organisations.",
        others_other:
          'Nous vous avons aussi envoyé par e-mail des liens pour confirmer la suppression de vos comptes dans {count} autres organisations.',
      },
      deleted: {
        title: 'Ce qui est supprimé',
        now: 'Immédiatement : vous êtes déconnecté sur tous les téléphones et navigateurs, et vos clés API cessent de fonctionner.',
        later:
          'Après {days} jours : votre nom, votre adresse e-mail, votre numéro de téléphone et vos autres informations personnelles, vos notifications et vos vues enregistrées.',
      },
      kept: {
        title: 'Ce qui est conservé, sans vos informations',
        records:
          "Les enregistrements de {organisation} : quels équipements vous aviez et quand, inventaires, réparations et journal d'audit affichent « Personne effacée ».",
        theOrganisation: "L'organisation",
        items_one:
          '{count} article vous est encore attribué. Il reste enregistré sous « Personne effacée » ; vos administrateurs en sont informés.',
        items_many:
          "{count} d'articles vous sont encore attribués. Ils restent enregistrés sous « Personne effacée » ; vos administrateurs en sont informés.",
        items_other:
          '{count} articles vous sont encore attribués. Ils restent enregistrés sous « Personne effacée » ; vos administrateurs en sont informés.',
      },
      lastAdministrator: 'Vous êtes le seul administrateur de {organisation}',
      lastAdministratorBody:
        "Une organisation doit avoir au moins un administrateur. Désignez d'abord quelqu'un d'autre comme administrateur (dans l'application web : Paramètres > Utilisateurs), puis supprimez votre compte. Pour fermer toute l'organisation, contactez l'assistance.",
      blocked:
        "Envoyez-les d'abord (Réessayer maintenant dans la file d'attente, ou abandonnez celles qui ont échoué) : elles seraient perdues avec votre connexion.",
      confirmTitle: 'Confirmez votre identité',
      passwordHint: 'Le mot de passe de {email}',
      codeLabel: "Code d'authentification",
      codeHint: "Le code à 6 chiffres de votre application d'authentification",
      all: 'Supprimer aussi mes comptes dans {organisations} (nous vous envoyons un lien pour chacun)',
      allLabel: 'Supprimer aussi mes comptes dans les autres organisations avec cet e-mail',
      enterPassword: 'Saisissez votre mot de passe.',
      enterCode: "Saisissez le code à 6 chiffres de votre application d'authentification.",
      problems: {
        offline: 'Aucune connexion au serveur. Supprimer votre compte nécessite une connexion.',
        wrongPassword: 'Le mot de passe ou le code est incorrect.',
        lastAdministrator:
          "Vous êtes le seul administrateur de cette organisation. Désignez d'abord quelqu'un d'autre comme administrateur (dans l'application web : Paramètres > Utilisateurs).",
        failed: 'Échec de la suppression du compte. Réessayez.',
      },
    },
  },
  home: {
    offline: {
      title: 'Hors ligne',
      body: "Serveur injoignable. Votre connexion est conservée ; tirez vers le bas ou rouvrez l'application pour réessayer.",
    },
    greeting: 'Bonjour, {name}',
    identity: '{organisation} · {role}',
    role: {
      administrator: 'Administrateur',
      assetManager: "Gestionnaire d'équipements",
      technician: 'Technicien',
      viewer: 'Lecteur',
      signedIn: 'Connecté',
    },
    queue: {
      none: "En attente d'envoi",
      hint: "Ouvre la file d'attente",
    },
    scopedTo: 'Limité à : {scope}',
    stocktake: {
      title: 'Inventaire en cours',
      body: 'Vous étiez en train de compter un inventaire sur ce téléphone.',
      resume: "Reprendre l'inventaire",
    },
    mfa: {
      title: 'Vérification en deux étapes requise',
      body: "Votre organisation exige la vérification en deux étapes. Activez-la dans l'application web (Compte, Sécurité), puis reconnectez-vous ici.",
    },
    actions: {
      title: 'Ce que vous pouvez faire',
      none: "Votre rôle n'a aucune action de terrain. Demandez à un administrateur si vous en avez besoin.",
      label: '{title}, {subtitle}',
      comingIn: '{subtitle} (disponible dans {arrives})',
      scan: {
        title: 'Scanner une étiquette',
        subtitle: 'Rechercher un équipement par son code QR ou son code-barres',
        hint: 'Ouvre le scanner',
      },
      checkout: {
        title: 'Attribuer',
        subtitle: 'Remettre un appareil à une personne ou à un emplacement',
        hint: "Ouvre le scanner ; scannez ensuite l'équipement",
      },
      checkin: {
        title: 'Restituer',
        subtitle: 'Reprendre un appareil',
        hint: "Ouvre le scanner ; scannez ensuite l'équipement",
      },
      transfer: {
        title: 'Transférer',
        subtitle: "Remettre un appareil directement à quelqu'un d'autre",
        hint: "Ouvre le scanner ; scannez ensuite l'équipement",
      },
      loaners: {
        title: 'Réserve de prêt',
        subtitle: 'Prêts et retours rapides',
        hint: 'Ouvre les réserves de prêt',
      },
      repairs: {
        title: 'Réparations',
        subtitle: 'Enregistrer une réparation sur le terrain',
        hint: "Ouvre le scanner ; scannez ensuite l'équipement",
      },
      stocktake: {
        title: 'Inventaire',
        subtitle: 'Contrôler une salle en scannant',
        hint: 'Ouvre les inventaires',
      },
    },
    recent: {
      title: 'Modifiés récemment',
      error: 'Impossible de charger les équipements.',
      loading: 'Chargement…',
      empty: "Aucun équipement pour l'instant.",
      overdue: 'En retard',
      opensCard: "Ouvre la fiche de l'équipement",
    },
    totals: {
      title: 'Équipements dans votre périmètre',
      total_one: '{total} équipement dans votre périmètre',
      total_many: "{total} d'équipements dans votre périmètre",
      total_other: '{total} équipements dans votre périmètre',
      unknown: 'Équipements de votre périmètre inconnus',
      stale: 'Derniers totaux connus : le serveur est injoignable.',
      unavailable: 'Totaux indisponibles : le serveur est injoignable.',
      trend: '12 dernières semaines : de {from} à {to}',
      summary: 'Résumé des statuts',
      available: 'Disponibles',
      onLoan: 'En prêt',
      overdue: 'En retard',
      notDeployable: 'Indisponibles',
      count: '{label} : {value}',
      notKnown: 'inconnu',
    },
  },
  help: {
    title: 'Aide et assistance',
    intro:
      "Une question, un problème de fonctionnement ou la facturation : écrivez à l'équipe Axemtra. Nous répondons par e-mail.",
    guides: {
      title: 'Guides',
      subtitle: 'Aide pas à pas sur notre site web',
      hint: 'Ouvre les guides dans votre navigateur',
    },
    email: {
      title: 'Assistance par e-mail',
      hint: 'Ouvre votre application de messagerie',
    },
    contact: {
      title: "Contacter l'assistance",
      sentTitle: 'Envoyé : {reference}',
      sentBody:
        'Nous répondons par e-mail à {replyTo}. Mentionnez {reference} si vous nous réécrivez à ce sujet.',
      subject: 'Objet',
      message: 'Message',
      messageHint:
        "Ce dont vous avez besoin, avec vos propres mots. N'envoyez jamais de mots de passe ni de clés.",
      replyTo: 'Vous pouvez répondre à',
      yourEmail: 'Votre adresse e-mail',
      send: 'Envoyer',
    },
    categories: {
      question: 'Question',
      problem: 'Quelque chose ne fonctionne pas',
      billing: 'Facturation',
      other: 'Autre',
    },
    problems: {
      empty: 'Écrivez votre message.',
      tooShort: 'Écrivez au moins {min} caractères pour que nous puissions vous aider.',
      tooLong: 'Faites court, moins de {max} caractères (actuellement {length}).',
      offline: 'Serveur injoignable. Vérifiez la connexion et renvoyez le message.',
      rateLimited:
        'Vous avez envoyé plusieurs messages au cours de la dernière heure. Réessayez plus tard ou écrivez-nous à {email}.',
      refused: 'Le message a été refusé. Vérifiez-le et renvoyez-le.',
      failed: "Votre message n'a pas été envoyé. Réessayez ou écrivez-nous à {email}.",
    },
    lookIn: {
      title: 'Si nous devons consulter vos données',
      body: "Pour examiner un problème, l'assistance peut demander à un administrateur de votre organisation d'accorder l'accès de l'assistance, dans l'application web sous Paramètres > Accès de l'assistance. Personne de notre côté ne peut consulter vos données sans cet accord, et l'accès prend fin de lui-même.",
      note: "L'assistance intervient uniquement via l'application web. L'application mobile n'a pas de mode assistance.",
    },
  },
  queue: {
    title: "En attente d'envoi",
    waiting_one: "{count} action en attente d'envoi",
    waiting_many: "{count} d'actions en attente d'envoi",
    waiting_other: "{count} actions en attente d'envoi",
    refused: 'refusée',
    empty: {
      title: 'Rien en attente',
      body: 'Toutes les actions sont arrivées au serveur.',
    },
    intro:
      "Ces actions sont enregistrées sur ce téléphone et sont envoyées automatiquement au retour de la connexion. Renvoyer une action ne l'applique jamais deux fois.",
    section: "File d'attente · {count}",
    item: {
      savedJustNow: "Enregistrée à l'instant",
      savedMinutesAgo: 'Enregistrée il y a {minutes} min',
      savedAt: 'Enregistrée à {time}',
      photos_one: '{count} photo',
      photos_many: '{count} de photos',
      photos_other: '{count} photos',
      failed: 'Échec : {title}. {body}',
      waitingBecause: "En attente d'envoi : {title}.",
      waiting: "En attente d'envoi.",
      confirmFailed: "Abandonner cette action ? Elle n'a pas été appliquée.",
      confirmWaiting:
        "Abandonner cette action ? Si elle est déjà arrivée au serveur avant la coupure de la connexion, elle y reste effectuée : vérifiez l'équipement.",
      openAsset: "Ouvrir l'équipement",
    },
    banner: {
      failed_one: '{count} action a échoué',
      failed_many: "{count} d'actions ont échoué",
      failed_other: '{count} actions ont échoué',
      failedBody: '{summary} : {reason}.',
      sending_one: 'Envoi de {count} action…',
      sending_many: "Envoi de {count} d'actions…",
      sending_other: 'Envoi de {count} actions…',
      noConnection: 'Aucune connexion',
      waitingBody: '{waiting}.',
      sent: 'Tout est envoyé.',
      view: 'Afficher',
    },
    entry: {
      behind: {
        title: "En attente de l'action précédente",
        body: "Envoyée dès que l'action précédente est arrivée au serveur. Rien n'est appliqué deux fois.",
      },
      updateRequired: {
        title: "En attente de la mise à jour de l'application",
        body: "Ce serveur exige une version plus récente de l'application. L'action est conservée sur ce téléphone et sera envoyée après la mise à jour.",
      },
    },
    note: {
      photoRejected: 'Une photo a été rejetée par le contrôle des fichiers et a été écartée.',
      photoNotUploaded: "Une photo n'a pas pu être envoyée et a été écartée.",
      photoRefused: 'Une photo a été refusée par le serveur et a été écartée.',
    },
  },
  problems: {},
  ui: {
    searchPicker: {
      empty: 'Aucun résultat.',
      changeHint: 'Choisir un autre {label}',
      remove: 'Retirer',
      removeLabel: 'Retirer {value}',
      removeHint: 'Laisse {label} vide',
      keep: 'Conserver {value}',
      recent: 'Récents',
      recentItem: '{label}, {detail}',
      searching: 'Recherche en cours',
      failed: 'Recherche impossible. Vérifiez la connexion et réessayez.',
    },
  },
  scan: {
    title: 'Scanner',
    subtitle: {
      lookUp: 'Rechercher un équipement',
      checkout: "Scannez l'équipement à attribuer",
      checkin: "Scannez l'équipement à restituer",
      transfer: "Scannez l'équipement à transférer",
      repair: "Scannez l'équipement pour enregistrer une réparation",
    },
    manual: {
      title: 'Saisir un numéro',
      intro:
        "Saisissez le numéro d'inventaire (le texte sous le code-barres) ou le code sous le code QR.",
      fieldLabel: "Numéro d'inventaire ou code de l'étiquette",
      lookUp: 'Rechercher',
      backToCamera: "Retour à l'appareil photo",
      enterTag: 'Saisir le numéro manuellement',
      enterManually: 'Saisir manuellement',
    },
    starting: "Démarrage de l'appareil photo",
    permission: {
      title: "Accès à l'appareil photo",
      intro:
        "L'appareil photo lit les étiquettes des équipements : codes QR et codes-barres. Rien n'est enregistré ni envoyé.",
      blocked:
        "L'accès à l'appareil photo est désactivé pour cette application ou restreint sur ce téléphone. Activez-le dans les réglages du téléphone ou saisissez le numéro à la main.",
      denied: "L'accès à l'appareil photo n'a pas été autorisé.",
      allow: "Autoriser l'appareil photo",
    },
    camera: {
      viewfinder: "Viseur de l'appareil photo",
      torch: 'Lampe torche',
      torchHint: 'Allume ou éteint la lampe du téléphone',
      lightOn: 'Lampe allumée',
      light: 'Lampe',
      lookingUp: 'Recherche…',
      lookingUpLabel: 'Recherche en cours',
      point: 'Pointez vers un code QR ou un code-barres',
      errorTitle: "L'appareil photo n'a pas pu démarrer",
      startFailed: "L'appareil photo n'a pas pu démarrer.",
      errorBody: '{error} Saisissez plutôt le numéro à la main.',
    },
    last: {
      prefix: 'Dernier :',
      label: 'Dernier : {item}, {title}',
      hint: "Ouvre l'équipement",
    },
    continuous: {
      label: 'Scan continu',
      note: "(rester sur l'appareil photo)",
      hint: "Garde l'appareil photo ouvert et affiche chaque résultat sur la ligne Dernier",
    },
    problem: {
      createAsset: 'Créer un équipement',
      createAssetHint: 'Crée un équipement avec ce code',
      labelNotCreatable: '{title}. {body}',
    },
    lookup: {
      noAnswer: "Le serveur n'a envoyé aucune réponse.",
      signedOut: 'Vous avez été déconnecté. Connectez-vous à nouveau.',
      failed: "Une erreur s'est produite. Réessayez.",
      failedTitle: 'La recherche a échoué',
      notFound: {
        title: 'Aucun équipement avec cette étiquette',
        body: "Rien ne correspond à {code} dans votre organisation et vos emplacements. Vérifiez l'étiquette ou saisissez le numéro à la main.",
      },
      ambiguous: {
        title: 'Plusieurs équipements ont ce numéro de série',
        body: "Scannez plutôt l'étiquette de l'équipement ou saisissez son numéro d'inventaire.",
      },
      throttled: {
        title: 'Trop de recherches sans résultat',
        body: 'Patientez {wait}, puis réessayez.',
        waitMinutes: '{minutes} min',
        waitFew: 'quelques minutes',
      },
      offline: {
        title: 'Aucune connexion au serveur',
        body: 'Vérifiez le Wi-Fi ou les données mobiles, puis réessayez.',
      },
      other: {
        accessory: 'Accessoire',
        consumable: 'Consommable',
        title: '{kind} : {name}',
        accessoryBody:
          "Cette étiquette appartient à un accessoire. Pour l'instant, l'application n'affiche que les équipements ; ouvrez-le dans l'application web.",
        consumableBody:
          "Cette étiquette appartient à un consommable. Pour l'instant, l'application n'affiche que les équipements ; ouvrez-le dans l'application web.",
      },
    },
    cardAction: {
      checkin: 'Restituer',
      checkout: 'Attribuer',
      transfer: 'Transférer',
      openRepair: 'Enregistrer une réparation',
    },
    label: {
      scanned: "l'étiquette scannée",
      scannedStart: "L'étiquette scannée",
    },
    timings: {
      summary: 'Derniers {shown} : {values} ms · médiane sur {total} : {median} ms',
    },
    strip: {
      working: 'Traitement…',
      next: "Pointez vers l'étiquette suivante",
      intro:
        "L'appareil photo lit les étiquettes l'une après l'autre. Autorisez-le ou saisissez chaque code ci-dessous.",
      manualLabel: 'Numéro ou code',
      add: 'Ajouter',
    },
  },
  assets: {
    title: 'Équipements',
    scope: 'Dans votre périmètre',
    overdue: 'En retard',
    search: {
      label: 'Rechercher des équipements',
      placeholder: 'Rechercher par nom, numéro ou numéro de série',
    },
    filter: {
      all: 'Tous',
      ready: 'Disponibles',
      out: 'En prêt',
      overdue: 'En retard',
      repair: 'Indisponibles',
    },
    list: {
      errorTitle: 'Impossible de charger les équipements.',
      errorBody: 'Vérifiez la connexion et réessayez.',
      rowHint: "Ouvre la fiche de l'équipement",
      loading: 'Chargement',
      loadingMore: 'Chargement de la suite',
      noMatch: 'Aucun équipement ne correspond.',
      none: "Aucun équipement pour l'instant.",
    },
    card: {
      back: 'Scanner',
      backHint: 'Retour au scanner',
      scanAnother: 'Scanner une autre étiquette',
      loading: "Chargement de l'équipement",
      lookingUp: 'Recherche…',
      loadingValue: 'Chargement…',
      logRepair: 'Enregistrer une réparation',
      photoOf: 'Photo de {title}',
      photoLoading: 'Chargement de la photo',
      noPhoto: 'Aucune photo',
      holder: {
        person: 'Détenu par',
        location: 'Attribué à',
        asset: 'Fait partie de',
      },
      holderHidden: 'Une personne hors de votre périmètre',
      due: 'Retour prévu {date}',
      licencesOf: 'Licences de {name}',
      licencesHint: "Ouvre la personne et les licences qu'elle détient",
      archived: 'Cet équipement est archivé.',
      detail: {
        location: 'Emplacement',
        model: 'Modèle',
        category: 'Catégorie',
        serial: 'N° de série',
        line: '{label}, {value}',
      },
      actions: 'Actions',
      noActions:
        'Aucune action possible sur cet équipement pour le moment. Vous pouvez le rechercher.',
      blocked:
        "Une action pour cet équipement est en attente d'envoi. Envoyez-la ou abandonnez-la d'abord.",
      repairAfterCheckin:
        "Pour enregistrer une réparation, restituez d'abord l'équipement : la restitution propose Enregistrer une réparation.",
      repairs: {
        title: 'Réparations',
        reported: 'Signalée {date}',
        done: 'terminée {date}',
        close: 'Clôturer la réparation',
      },
      photos: {
        title: "Photos d'attribution",
        lastCheckout: 'Dernière attribution, {date}',
        lastCheckoutTo: 'Dernière attribution, {date}, à {who}',
        lastCheckin: 'Dernière restitution, {date}',
        label: '{title}, photo {n} sur {total}',
      },
      scanNext: 'Scanner le suivant',
    },
    create: {
      title: 'Nouvel équipement',
      done: {
        title: 'Équipement créé',
        uploading: 'Envoi de la photo, {percent} %',
        scanning: 'Analyse antivirus de la photo en cours…',
        set: 'Photo définie.',
        photoProblem: "L'équipement a été créé sans sa photo",
        open: "Ouvrir l'équipement",
      },
      queued: {
        sent: 'Envoyé',
        sentLine: "{summary} : terminé. Scannez son étiquette pour l'ouvrir.",
        waiting:
          'Enregistré, nouvelle tentative à venir : {summary}. Il sera créé une seule fois au retour de la connexion.',
        photoNote:
          "La photo n'est pas conservée avec lui : ajoutez-la ensuite depuis la fiche (application web, Modifier).",
        failed: 'Échec',
      },
      scannedCode: 'Code scanné',
      useAs: 'Utiliser le code scanné comme',
      use: {
        tag: "Numéro d'inventaire",
        serial: 'Numéro de série',
        none: "Aucun (numéro d'inventaire généré automatiquement)",
      },
      loadingCategories: 'Chargement des catégories',
      category: {
        label: 'Catégorie',
        placeholder: 'Rechercher une catégorie',
      },
      model: {
        label: 'Modèle (facultatif)',
        placeholderOf: 'Rechercher un modèle de {category}',
        placeholder: 'Rechercher un modèle',
      },
      location: {
        label: 'Emplacement (facultatif)',
        placeholder: 'Rechercher un emplacement',
      },
      name: 'Nom (facultatif)',
      creating: 'Création…',
      submit: 'Créer',
      newAsset: 'Nouvel équipement',
      summary: 'Créer un équipement ({what})',
      validation: {
        category: 'Choisissez une catégorie.',
        tag: "Un numéro d'inventaire compte de 1 à {max} caractères, sans espace. Utilisez plutôt le code comme numéro de série.",
        name: '{max} caractères au maximum.',
        field: 'Vérifiez ce champ.',
      },
      labelNotCreatable: {
        title: 'Cette étiquette ne permet pas de créer un équipement',
        body: "Il s'agit d'une étiquette Axemtra, dont le code est généré par le serveur pour un seul équipement. Créez l'équipement dans l'application web et imprimez une nouvelle étiquette, ou scannez le code-barres de l'appareil lui-même.",
      },
      photo: {
        rejected: 'La photo a été rejetée par le contrôle des fichiers.',
        tooLong:
          "L'analyse antivirus a pris trop de temps. La photo se trouve dans les fichiers de l'équipement ; définissez-la comme photo dans l'application web.",
        failedWith:
          "La photo n'a pas pu être définie : {error}. Ajoutez-la avec Modifier dans l'application web.",
        failed:
          "La photo n'a pas pu être définie. Ajoutez-la avec Modifier dans l'application web.",
      },
      failure: {
        generic: {
          title: "Une erreur s'est produite",
          body: 'Réessayez.',
        },
        inFlight: {
          title: 'Traitement en cours',
          body: "Le serveur traite encore cette demande. Une nouvelle tentative aura lieu sous peu ; rien n'est appliqué deux fois.",
        },
        tagTaken: {
          title: 'Ce numéro est déjà pris',
          body: "Un autre équipement de votre organisation porte déjà ce numéro d'inventaire. Utilisez le code comme numéro de série ou laissez le numéro d'inventaire être généré automatiquement.",
        },
        forbidden: {
          title: 'Non autorisé',
          body: "Votre rôle ne permet pas de créer des équipements. Demandez à un gestionnaire d'équipements ou à un administrateur.",
        },
        notFound: {
          title: 'Introuvable',
          body: "La catégorie, le modèle ou l'emplacement a disparu ou se trouve hors de vos emplacements.",
        },
        invalid: {
          title: 'Vérifiez le formulaire',
          body: 'Certains champs demandent votre attention.',
        },
        signedOut: {
          title: 'Déconnecté',
          body: 'Votre connexion a pris fin. Connectez-vous à nouveau.',
        },
        server: {
          title: "Le serveur n'a pas pu effectuer l'opération",
          body: "Il a répondu {status}. Réessayez ; rien n'est appliqué deux fois.",
        },
      },
    },
  },
  repairs: {
    title: {
      open: 'Enregistrer une réparation',
      close: 'Clôturer la réparation',
    },
    done: {
      logged: 'Réparation enregistrée',
      closed: 'Réparation clôturée',
      loggedFor: 'Réparation enregistrée pour {tag}.',
      closedLine: 'La réparation de {tag} est clôturée.',
      scanning:
        "L'analyse antivirus de la photo est en cours ; elle s'affichera dès qu'elle sera saine.",
    },
    queued: {
      sent: 'Envoyée',
      sentLine: '{summary} : terminé.',
      failed: 'Échec',
      waiting:
        "Enregistrée, nouvelle tentative à venir : {summary}. Elle sera envoyée au retour de la connexion ; rien n'est appliqué deux fois.",
    },
    loading: 'Chargement',
    offline: {
      title: 'Aucune connexion au serveur',
      close:
        'Une réparation se clôture avec sa dernière version, ce qui nécessite la connexion. Réessayez quand elle sera revenue.',
      open: "Rouvrez l'équipement une fois la connexion revenue.",
    },
    missing: {
      title: 'Ouverture impossible',
      body: "L'équipement ou la réparation a peut-être été supprimé ou se trouve hors de vos emplacements.",
    },
    status: 'Statut : {name}',
    summary: '{title} · signalée {date}',
    summaryQuoted: '{title} · signalée {date} · devis {cost}',
    notPossible: {
      title: 'Impossible pour le moment',
      checkedOut:
        "{tag} est attribué à {name}. Restituez-le d'abord ; la restitution propose Enregistrer une réparation.",
      cannot:
        "Impossible d'ouvrir une réparation pour cet équipement dans son état actuel ou avec votre rôle.",
      back: 'Retour à la fiche',
    },
    form: {
      date: 'Date',
      finishedOn: 'Terminée le',
      dateHint: 'AAAA-MM-JJ',
      today: "Aujourd'hui",
      yesterday: 'Hier',
      what: "Ce qui s'est passé",
      whatHint: 'Par exemple « Écran fissuré, à remplacer ».',
      details: 'Détails (facultatif)',
      resolution: 'Ce qui a été fait (facultatif)',
      quotedCost: 'Coût du devis (facultatif)',
      finalCost: 'Coût final (facultatif)',
      costHint: 'En {currency}.',
      costHintOpen: 'En {currency}. Vous pourrez le modifier à la clôture de la réparation.',
      statusWhile: "Statut de l'équipement pendant la réparation",
      keepStatus: 'Conserver son statut actuel',
      statusWhenDone: "Statut de l'équipement une fois terminée",
      statusBefore: "Le statut qu'il avait auparavant",
      waitingPhoto: "En attente de la fin de l'envoi de la photo",
      saving: 'Enregistrement…',
      save: 'Enregistrer',
      close: 'Clôturer la réparation',
    },
    statusLabel: {
      open: 'Ouverte',
      in_progress: 'En cours',
      completed: 'Terminée',
      cancelled: 'Annulée',
    },
    kind: {
      repair: 'Réparation',
      maintenance: 'Maintenance',
      inspection: 'Inspection',
      upgrade: 'Mise à niveau',
    },
    money: '{currency} {amount}',
    summaryOpen: 'Enregistrer une réparation pour {tag} : {title}',
    summaryClose: 'Clôturer la réparation de {tag} : {title}',
    validation: {
      chooseDate: 'Choisissez une date.',
      dateFormat: 'Saisissez la date au format AAAA-MM-JJ, par exemple 2026-12-02.',
      future: 'La date ne peut pas être dans le futur.',
      beforeReported: 'La date ne peut pas être antérieure au signalement de la réparation.',
      describe: 'Décrivez ce qui doit être fait.',
      atMost: '{max} caractères au maximum.',
      amount: 'Saisissez un montant, par exemple {example}.',
      amountAmbiguous: 'Ce montant peut se lire de deux façons. Écrivez-le comme {example}.',
      amountDecimals_one: 'Les montants en {currency} ont au plus {count} décimale.',
      amountDecimals_many: 'Les montants en {currency} ont au plus {count} décimales.',
      amountDecimals_other: 'Les montants en {currency} ont au plus {count} décimales.',
      amountNoDecimals: "Les montants en {currency} n'ont pas de décimales.",
      field: 'Vérifiez ce champ.',
    },
    failure: {
      generic: {
        title: "Une erreur s'est produite",
        body: 'Réessayez.',
      },
      inFlight: {
        title: 'Traitement en cours',
        body: "Le serveur traite encore cette demande. Une nouvelle tentative aura lieu sous peu ; rien n'est appliqué deux fois.",
      },
      checkedOut: {
        title: 'Attribué',
        body: "L'équipement est attribué. Restituez-le d'abord ; la restitution propose Enregistrer une réparation.",
      },
      changed: {
        title: 'Cette réparation a été modifiée',
        body: "Quelqu'un a modifié la réparation après votre ouverture. Elle a été rechargée ; vérifiez et réessayez.",
      },
      notPossible: {
        title: 'Impossible pour le moment',
        body: "La réparation ou l'équipement a changé.",
      },
      forbidden: {
        title: 'Non autorisé',
        body: "Votre rôle n'autorise pas les réparations. Demandez à un administrateur si vous en avez besoin.",
      },
      notFound: {
        title: 'Introuvable',
        body: "Cet équipement ou cette réparation n'existe pas ou se trouve hors de vos emplacements.",
      },
      invalid: {
        title: 'Vérifiez le formulaire',
        body: 'Certains champs demandent votre attention.',
      },
      signedOut: {
        title: 'Déconnecté',
        body: 'Votre connexion a pris fin. Connectez-vous à nouveau.',
      },
      server: {
        title: "Le serveur n'a pas pu effectuer l'opération",
        body: "Il a répondu {status}. Réessayez ; rien n'est appliqué deux fois.",
      },
    },
  },
  custody: {
    titles: {
      checkout: 'Attribuer',
      checkin: 'Restituer',
      transfer: 'Transférer',
    },
    sending: {
      checkout: 'Attribution…',
      checkin: 'Restitution…',
      transfer: 'Transfert…',
    },
    doneTitle: {
      checkout: 'Attribué',
      checkin: 'Restitué',
      transfer: 'Transféré',
    },
    describe: {
      checkout: 'Attribuer {tag}',
      checkoutTo: 'Attribuer {tag} à {target}',
      checkin: 'Restituer {tag}',
      transfer: 'Transférer {tag}',
      transferTo: 'Transférer {tag} à {target}',
    },
    condition: {
      label: 'État',
      notRecorded: 'Non renseigné',
      good: 'Bon',
      fair: 'Correct',
      poor: 'Mauvais',
      damaged: 'Endommagé',
    },
    presets: {
      tomorrow: 'Demain',
      inAWeek: 'Dans une semaine',
      inAMonth: 'Dans un mois',
      noDate: 'Sans date',
    },
    validation: {
      dateFormat: 'Saisissez la date au format AAAA-MM-JJ, par exemple 2026-12-18.',
      datePast: 'La date ne peut pas être dans le passé.',
      maxCharacters: '{max} caractères au maximum.',
      chooseTarget: 'Choisissez qui ou où il va.',
      alreadyThere: 'Il y est déjà. Choisissez une autre personne ou un autre emplacement.',
      checkField: 'Vérifiez ce champ.',
    },
    failure: {
      generic: {
        title: "Une erreur s'est produite",
        body: 'Réessayez.',
      },
      alreadyCheckedOut: {
        title: 'Déjà attribué',
        body: "Cet équipement est déjà attribué. La fiche affiche son état actuel ; restituez-le d'abord.",
        bodyTo:
          "Cet équipement est déjà attribué à {holder}. La fiche affiche son état actuel ; restituez-le d'abord.",
      },
      notCheckedOut: {
        title: 'Non attribué',
        body: 'Cet équipement a déjà été restitué. La fiche affiche son état actuel.',
      },
      notDeployable: {
        title: 'Attribution impossible',
        body: "L'équipement n'est pas dans un état qui permet l'attribution (par exemple en réparation, perdu ou en attente). La fiche affiche son statut actuel.",
      },
      inFlight: {
        title: 'Toujours en cours de traitement',
        body: "Le serveur traite encore cette demande. Elle sera réessayée sous peu ; rien n'est appliqué deux fois.",
      },
      keyReuse: {
        title: 'Envoi impossible',
        body: "Cette demande a été modifiée après son premier envoi. Recommencez l'action.",
      },
      changed: {
        title: 'Cet équipement a été modifié',
        body: "Quelqu'un a modifié cet équipement après votre ouverture. Il a été rechargé ; vérifiez le formulaire et réessayez.",
        bodyWith:
          "Quelqu'un a modifié cet équipement après votre ouverture (il est désormais détenu par {holder}). Il a été rechargé ; vérifiez le formulaire et réessayez.",
      },
      conflict: {
        title: "Impossible pour l'instant",
        body: "L'équipement n'est pas dans un état qui le permet.",
      },
      forbidden: {
        title: 'Non autorisé',
        body: 'Votre rôle ne permet pas cette action. Demandez à un administrateur si vous en avez besoin.',
      },
      notFound: {
        title: 'Introuvable',
        body: "Cet équipement (ou la personne ou l'emplacement choisi) n'existe pas ou se trouve en dehors de vos emplacements.",
      },
      invalid: {
        title: 'Vérifiez le formulaire',
        body: 'Certains champs demandent votre attention.',
      },
      signedOut: {
        title: 'Déconnecté',
        body: 'Votre session a pris fin. Reconnectez-vous.',
      },
      tooMany: {
        title: 'Trop de requêtes',
        body: 'Patientez un instant, puis réessayez.',
      },
      server: {
        title: "Le serveur n'a pas pu effectuer l'action",
        body: "Il a répondu {status}. Réessayez ; rien n'est appliqué deux fois.",
        bodyWithRequest:
          "Il a répondu {status}. Réessayez ; rien n'est appliqué deux fois. Requête {requestId}.",
      },
    },
    undo: {
      network:
        "Serveur injoignable : l'action sur {tag} n'a donc pas été annulée. Annulez-la dans l'application web si nécessaire.",
      changed: "{tag} a été modifié entre-temps : l'action ne peut plus être annulée.",
      expired: "Trop tard pour annuler l'action sur {tag}.",
      withDetail: "L'action sur {tag} n'a pas pu être annulée : {detail}",
      failed: "L'action sur {tag} n'a pas pu être annulée.",
      button: 'Annuler ({seconds} s)',
      hint: 'Vous pouvez annuler pendant {seconds} secondes',
    },
    timeout: "Le serveur n'a pas répondu à temps.",
    form: {
      loadOffline: {
        title: 'Pas de connexion au serveur',
        body: "Ouvrez l'équipement depuis sa fiche une fois la connexion rétablie.",
      },
      loadMissing: {
        title: "Impossible d'ouvrir cet équipement",
        body: 'Il a peut-être été supprimé ou se trouve en dehors de vos emplacements. Revenez en arrière et scannez-le à nouveau.',
      },
      loading: 'Chargement…',
      loadingLabel: "Chargement de l'équipement",
      stale: {
        title: 'Hors ligne',
        body: "L'équipement n'a pas pu être relu. L'action est enregistrée et sera envoyée au retour de la connexion.",
      },
      from: 'De {name}',
      currentLocation: 'Emplacement actuel',
      notAllowed: {
        title: "Impossible pour l'instant",
        body: '{action} : impossible pour cet équipement dans son état actuel ou avec votre rôle.',
        back: 'Retour à la fiche',
      },
      openRepair: {
        title: 'Réparation en cours',
        body: "Cet équipement a une réparation en cours (enregistrée le {date} : {title}). L'attribuer quand même ?",
      },
      targetTypes: {
        person: 'Personne',
        location: 'Emplacement',
        asset: 'Équipement',
      },
      targetSearch: {
        person: 'Rechercher une personne par nom ou e-mail',
        location: 'Rechercher des emplacements',
        asset: "Rechercher par numéro d'inventaire ou nom",
      },
      checkoutTo: 'Attribuer à',
      transferTo: 'Transférer à',
      expectedReturn: {
        label: 'Retour prévu (facultatif)',
        hint: "AAAA-MM-JJ ; laissez vide s'il n'y a pas d'échéance.",
        placeholder: 'AAAA-MM-JJ',
        due: 'À restituer le {date}',
      },
      notes: 'Notes (facultatif)',
      statusAfterCheckout: "Statut après l'attribution",
      statusAfterCheckin: 'Statut après la restitution',
      statusDefault: 'Par défaut',
      statusDefaultReady: 'Par défaut (disponible)',
      locationNow: 'Emplacement de restitution',
      searchLocations: 'Rechercher des emplacements',
      physicalDestination: {
        label: 'Destination physique (facultatif)',
        placeholder: "Uniquement si elle diffère de l'emplacement du nouveau détenteur",
      },
      reason: 'Motif (facultatif)',
      waitingForPhoto: "En attente de la fin de l'envoi de la photo",
      repairHint: {
        title: 'Une réparation est nécessaire ?',
        withRepairs:
          "Restituez-le ici, puis appuyez sur Enregistrer une réparation à l'écran suivant : la réparation peut le faire passer à un statut tel que En réparation.",
        withoutRepairs:
          'Restituez-le ici (choisissez un statut tel que En réparation si votre organisation en a un). Une personne qui gère les réparations pourra enregistrer la réparation.',
      },
    },
    done: {
      success: 'Réussi',
      undone: 'Annulé',
      backAsWas: '{tag} est revenu comme avant.',
      back: '{tag} est de retour.',
      due: 'À restituer le {date}',
      statusAfter: {
        checkout: "Statut après l'attribution : {status}",
        checkin: 'Statut après la restitution : {status}',
        transfer: 'Statut après le transfert : {status}',
      },
      scanning:
        "La photo est en cours d'analyse antivirus ; elle apparaît dans l'historique une fois l'analyse terminée.",
      logRepair: 'Enregistrer une réparation',
      logRepairHint: 'Ouvre la feuille de réparation de cet équipement',
      scanNext: 'Scanner le suivant',
    },
    queued: {
      sentTitle: 'Envoyé',
      sent: '{summary} : terminé.',
      failedTitle: 'Échec',
      saved:
        "Enregistré, nouvelle tentative à venir : {summary}. L'envoi aura lieu au retour de la connexion ; rien n'est appliqué deux fois.",
    },
    person: {
      fallbackName: 'Personne',
      noLicences: "Votre rôle n'affiche pas les licences.",
    },
    receipt: {
      ask: 'Demander à {name} de confirmer',
      earlierReport: 'Signalement précédent : « {comment} »',
      settingUnknown:
        'Impossible de lire le réglage de votre organisation. Cochez pour demander à {name} de confirmer.',
      emailed: 'Nous avons envoyé un lien par e-mail à {name}.',
      noEmail: '{name} n’a pas d’adresse e-mail.',
      confirmNow: 'Faire confirmer par {name} maintenant',
      afterSend: 'Vous pourrez confirmer une fois l’envoi effectué',
      waiting: 'En attente de confirmation',
      reported: 'Signalé comme incorrect par {name}',
      sortedBy: 'Réglé par {user}, {date}',
      confirmHere: 'Confirmer sur cet écran',
    },
    handOver: {
      title: 'Confirmer sur cet écran',
      giving: '{staff} vous remet {tag}',
      received: 'J’ai reçu {tag}',
      yourName: 'Votre nom',
      confirm: 'Confirmer',
      notRight: 'Quelque chose ne va pas',
      whatsWrong: 'Qu’est-ce qui ne va pas ?',
      counter: '{used} / {max}',
      send: 'Envoyer',
      recordedWith: 'Ceci est enregistré avec le compte de {staff}.',
      thankYou: 'Merci',
      thankYouText: 'Votre réponse est enregistrée.',
      back: 'Retour à l’actif',
      confirmed: 'Cette remise est déjà confirmée.',
      sorted: 'Ce signalement est déjà marqué comme réglé.',
      ended: 'Cette remise est terminée.',
      notAllowed:
        'Il faut l’autorisation d’attribuer des actifs pour enregistrer une confirmation.',
      required: 'Ce champ est obligatoire.',
      offline: 'Impossible de joindre le serveur. Vérifiez la connexion et réessayez.',
    },
  },
  photos: {
    title: 'Photos (facultatif)',
    photoN: 'Photo {n}',
    photoStatus: 'Photo {n} : {status}',
    remove: 'Supprimer',
    take: 'Prendre une photo',
    chooseFromGallery: 'Choisir dans la galerie',
    status: {
      preparing: 'Préparation…',
      uploading: 'Envoi {percent} %',
      scanning: 'Envoyée, analyse antivirus en cours',
      ready: 'Prête',
      kept: "Envoyée, elle deviendra la photo une fois l'équipement créé",
      later: "Pas de connexion : envoyée avec l'action au retour de la connexion",
      rejected: 'Rejetée par le contrôle du fichier : elle sera écartée',
      failed: 'Envoi impossible',
      failedWith: 'Envoi impossible : {error}',
    },
    error: {
      unreadable: "l'image n'a pas pu être lue",
      storageAnswered: 'Le stockage de fichiers a répondu {status}.',
      uploadFailed: "L'envoi a échoué.",
      rejected: 'La photo a été rejetée par le contrôle du fichier.',
      inFlight: 'Toujours en cours de traitement.',
    },
    camera: {
      permissionTitle: "Accès à l'appareil photo requis",
      permissionBody:
        "Pour photographier l'équipement, autorisez Axemtra à utiliser l'appareil photo.",
      allow: "Autoriser l'appareil photo",
      failed: "La photo n'a pas pu être prise. Réessayez.",
    },
  },
  stocktakes: {
    words: {
      found: 'Trouvé',
      missing: 'Manquant',
      unexpected: 'Inattendu',
      unknown: 'Inconnu',
      notCounted: 'Non compté',
    },
    scope: {
      filter: 'Filtre : {name}',
      savedFilter: 'Un filtre enregistré',
      below: '{place} et en dessous',
    },
    progress: {
      percent: '{percent} %',
      found: '{found} sur {expected} trouvés',
      done: 'Terminé',
      cancelled: 'Annulé',
    },
    unknownCode: 'Code inconnu',
    outcome: {
      found: 'Trouvé',
      alreadyCounted: 'Déjà compté',
      unexpected: 'Inattendu',
      unknown: 'Inconnu',
    },
    scanText: {
      foundAgain: "{label} a déjà été compté. Rien n'a changé.",
      found: '{label} trouvé.',
      unexpectedAgain: '{label} a déjà été enregistré comme inattendu.',
      elsewhere: "{label} n'est pas attendu ici : il est enregistré dans {place}.",
      noPlace: "{label} n'est pas attendu ici : aucun emplacement n'est enregistré pour lui.",
      unknownAgain: '{label} a déjà été enregistré comme inconnu.',
      unknownNew:
        '{label} : aucun équipement visible pour vous ne porte cette étiquette. Enregistré comme inconnu.',
    },
    holder: {
      anotherPlace: 'un autre emplacement',
      anotherAsset: 'un autre équipement',
      someone: "quelqu'un",
    },
    question: {
      checkedOut: '{label} est attribué à {holder}, mais il a été trouvé ici.',
      inPlace:
        "{label} est enregistré dans {place}, qui se trouve à l'intérieur de cet emplacement.",
      inPlaceNoName: "{label} est enregistré à l'intérieur de cet emplacement.",
      elsewhere: '{label} est enregistré dans {place}.',
      noPlace: "{label} n'a aucun emplacement enregistré.",
    },
    lastDetail: 'attribué à {holder}, trouvé ici',
    checkIn: {
      noRole: 'Votre rôle ne permet pas de restituer des équipements.',
      noPlace: "Cet inventaire n'a aucun emplacement où les restituer.",
    },
    completed: {
      summary: 'Inventaire terminé : {applied}, {ignored}.',
      summaryFailed: 'Inventaire terminé : {applied}, {ignored}, {failed}.',
      applied_one: '{count} modification appliquée',
      applied_many: '{count} de modifications appliquées',
      applied_other: '{count} modifications appliquées',
      ignored_one: "{count} laissé en l'état",
      ignored_many: "{count} laissés en l'état",
      ignored_other: "{count} laissés en l'état",
      failed_one: '{count} en échec',
      failed_many: '{count} en échec',
      failed_other: '{count} en échec',
    },
    problems: {
      generic: {
        title: "Une erreur s'est produite",
        body: 'Réessayez.',
      },
      closed: {
        title: 'Inventaire clos',
        body: 'Cet inventaire a été terminé ou annulé ; plus rien ne peut y être compté.',
      },
      inFlight: {
        title: 'Toujours en cours de traitement',
        body: "Le serveur traite encore cette demande. Elle sera réessayée sous peu ; rien n'est appliqué deux fois.",
      },
      keyReuse: {
        title: 'Envoi impossible',
        body: 'Cette demande a été modifiée après son premier envoi. Recommencez.',
      },
      notExpected: {
        title: 'Non attendu ici',
        body: 'Seuls les équipements attendus par cet inventaire peuvent être marqués comme trouvés ou manquants.',
      },
      forbidden: {
        title: 'Non autorisé',
        body: 'Votre rôle ne permet pas cette action. Marquer des équipements comme perdus ou les déplacer exige un rôle pouvant modifier les équipements ; les restituer exige un rôle pouvant restituer des équipements.',
      },
      notFound: {
        title: 'Introuvable',
        body: "Cet inventaire n'existe pas ou se trouve en dehors de vos emplacements.",
      },
      conflict: {
        title: "Impossible pour l'instant",
        body: "L'inventaire a changé entre-temps.",
      },
      changed: {
        title: 'Modifié entre-temps',
        body: "Quelqu'un a modifié cet inventaire. Il a été rechargé ; vérifiez-le et réessayez.",
      },
      invalid: {
        title: "Vérifiez l'inventaire",
        body: "Le serveur n'a pas pu accepter cette demande.",
      },
      tooMany: {
        title: 'Trop de codes inconnus',
        body: "Patientez une minute avant de scanner d'autres codes ne correspondant à aucun équipement.",
      },
    },
    queue: {
      theStocktake: "l'inventaire",
      anAsset: 'un équipement',
      start: "Démarrer l'inventaire : {what}",
      startUnnamed: 'Démarrer un nouvel inventaire',
      scan: 'Compter {code} dans {stocktake}',
      markFound: 'Marquer {tag} comme trouvé dans {stocktake}',
      markMissing: 'Marquer {tag} comme manquant dans {stocktake}',
      markPending: 'Marquer {tag} comme non compté dans {stocktake}',
      flag: 'Signaler {tag} pour vérification dans {stocktake}',
      clearFlag: 'Retirer le signalement de {tag} dans {stocktake}',
      complete: "Terminer l'inventaire : {stocktake}",
      cancel: "Annuler l'inventaire : {stocktake}",
    },
    decision: {
      move: 'À déplacer',
      check_in: 'À restituer',
      ignore: 'Ignoré',
      flag: 'Signalé',
    },
    list: {
      title: 'Inventaires',
      new: '+ Nouveau',
      newHint: 'Démarre un nouvel inventaire',
      openHint: "Ouvre l'inventaire",
      rowLabel: '{name} : {status}, {found}',
      starting_one: '{count} inventaire démarrera au retour de la connexion.',
      starting_many: "{count} d'inventaires démarreront au retour de la connexion.",
      starting_other: '{count} inventaires démarreront au retour de la connexion.',
      offline: {
        title: 'Pas de connexion au serveur',
        body: "Les inventaires n'ont pas pu être lus. Tirez vers le bas pour réessayer.",
      },
      error: {
        title: 'Impossible de charger les inventaires',
        body: 'Tirez vers le bas pour réessayer.',
      },
      loading: 'Chargement des inventaires',
      inProgress: 'En cours',
      noneActive: "Aucun inventaire n'est en cours de comptage. Démarrez-en un avec + Nouveau.",
      completed: 'Terminés',
    },
    start: {
      title: 'Nouvel inventaire',
      by: {
        label: 'Que compter',
        place: 'Un emplacement',
        filter: 'Un filtre enregistré',
      },
      place: {
        label: 'Emplacement',
        limitedLabel: 'Emplacement (votre rôle est limité à certains emplacements)',
        search: 'Rechercher des emplacements',
      },
      below: {
        label: 'Pièces et étagères situées en dessous',
        include: 'Les inclure',
        only: 'Cet emplacement uniquement',
      },
      filters: {
        loading: 'Chargement des filtres enregistrés…',
        none: "Aucun filtre enregistré. Enregistrez d'abord un filtre de la liste des équipements dans l'application web.",
        label: 'Filtre enregistré',
        shared: '{name} (partagé)',
      },
      name: {
        label: 'Nom (facultatif)',
        hint: "Par défaut : l'emplacement ou le filtre, et la date du jour.",
      },
      start: 'Démarrer',
      startHint:
        "Récupère maintenant la liste des équipements attendus et ouvre l'écran de comptage",
    },
    count: {
      titleFallback: 'Inventaire',
      counter: {
        pending: 'Attendus',
        found: 'Trouvés',
        missing: 'Manquants',
        unexpected: 'Inatt.',
      },
      section: {
        pending: 'Attendus, pas encore scannés',
        found: 'Trouvés',
        missing: 'Manquants',
        unexpected: 'Inattendus et inconnus',
      },
      empty: {
        pending: 'Tous les équipements attendus ont été comptés.',
        found: "Rien de trouvé pour l'instant.",
        missing: "Rien n'est marqué comme manquant.",
        unexpected: "Rien d'inattendu pour l'instant.",
      },
      loadFailed: {
        offline: {
          title: 'Pas de connexion au serveur',
          body: "L'inventaire n'a pas pu être lu. Réessayez au retour de la connexion.",
        },
        gone: {
          title: 'Inventaire introuvable',
          body: "Cet inventaire n'existe pas ou se trouve en dehors de vos emplacements.",
        },
        error: {
          title: "Impossible de charger l'inventaire",
          body: 'Réessayez.',
        },
        forget: "L'oublier sur ce téléphone",
      },
      progressLabel: '{percent} pour cent. {line}.',
      loading: "Chargement de l'inventaire",
      loadingList: 'Chargement de la liste',
      loadingMore: 'Chargement de la suite',
      listFailed:
        "La liste n'a pas pu être lue. Le scan fonctionne toujours : les scans sont enregistrés et comptés au retour de la connexion.",
      closed: {
        title: 'Cet inventaire est clos',
        cancelled: 'Il a été annulé. Plus rien ne peut y être compté.',
        completed: 'Il a été terminé. Plus rien ne peut y être compté.',
      },
      strip: {
        label: 'Scannez les étiquettes',
        hint: "Chaque étiquette est comptée dès qu'elle est lue. Continuez à scanner.",
        manualLabel: "Numéro d'inventaire ou code",
      },
      last: {
        prefix: 'Dernier :',
        accessibilityLabel: 'Dernier : {label} {word}. {text}',
        openHint: "Ouvre la fiche de l'équipement",
      },
      scan: {
        alreadySaved: 'Déjà enregistré',
        alreadySavedText:
          '{start} est déjà enregistré et sera compté à son arrivée sur le serveur.',
        sending: 'Envoi…',
        sent: '{start} envoyé.',
        saved: 'Enregistré',
        savedText:
          'Pas de connexion : {label} est enregistré et sera compté au retour de la connexion.',
        failedText: '{start} : {body}',
      },
      markedLater: {
        title: 'Enregistré sur ce téléphone',
        body: "{label} sera marqué au retour de la connexion. Rien n'est appliqué deux fois.",
      },
      waiting_one:
        '{count} scan enregistré sur ce téléphone : il sera compté au retour de la connexion.',
      waiting_many:
        '{count} de scans enregistrés sur ce téléphone : ils seront comptés au retour de la connexion.',
      waiting_other:
        '{count} scans enregistrés sur ce téléphone : ils seront comptés au retour de la connexion.',
      finish: 'Terminer…',
      summary: 'Récapitulatif',
      finishHint: 'Affiche ce qui a été trouvé et ce qui manque avant la validation',
      row: {
        unknownCode: "Aucun équipement visible pour vous n'a ce code",
        checkedOutTo: 'attribué à {name}',
        registeredIn: 'enregistré dans {place}',
        countedBy: 'par {name}',
        choose: 'Choisir',
        byHand: 'Manuellement',
        unexpected: '{label}, inattendu',
        unexpectedDecided: '{label}, inattendu, {decision}',
        chooseHint: 'Choisissez quoi en faire',
        markHint: {
          found: 'Marque {label} comme trouvé',
          missing: 'Marque {label} comme manquant',
          pending: 'Marque {label} comme non compté',
        },
      },
    },
    sheet: {
      checkedOut: 'Attribué',
      unexpected: 'Inattendu',
      overdue: 'En retard',
      wasDue: 'Retour prévu le {date}',
      due: 'À restituer le {date}',
      chosen: 'Choix : {decision}',
      flagged: 'Signalé pour vérification',
      thisPlace: 'cet emplacement',
      checkIn: 'Restituer ici',
      checkInHint: "Le restitue à {place} lors de la validation de l'inventaire",
      move: 'Déplacer vers {place}',
      moveHint: "Le déplace ici lors de la validation de l'inventaire",
      ignore: 'Ignorer',
      ignoreHint: 'Il reste enregistré là où il est',
      flag: 'Signaler pour vérification',
      flagHint: "Le signale immédiatement ; quelqu'un décide sur le web",
      openAsset: "Ouvrir l'équipement",
      later: 'Décider plus tard',
    },
    finish: {
      beforeSubmit: 'Avant de valider',
      summary: 'Récapitulatif',
      lineLabel: '{label} : {value}',
      notCountedYet: 'Pas encore comptés',
      checkedOutHere: 'Attribués, trouvés ici',
      unknownCodes: 'Codes inconnus',
      foundElsewhere: 'Trouvés à un autre emplacement',
      pendingNote:
        "Les équipements pas encore comptés sont considérés comme manquants à la validation de l'inventaire.",
      unexpectedTitle: 'Équipements inattendus',
      decisions: {
        move_one: '{count} à déplacer ici',
        move_many: '{count} à déplacer ici',
        move_other: '{count} à déplacer ici',
        checkIn_one: '{count} à restituer ici',
        checkIn_many: '{count} à restituer ici',
        checkIn_other: '{count} à restituer ici',
        ignore_one: '{count} ignoré',
        ignore_many: '{count} ignorés',
        ignore_other: '{count} ignorés',
        flag_one: '{count} signalé',
        flag_many: '{count} signalés',
        flag_other: '{count} signalés',
        undecided_one: '{count} sans choix (laissé où il est)',
        undecided_many: '{count} sans choix (laissés où ils sont)',
        undecided_other: '{count} sans choix (laissés où ils sont)',
        none: 'Aucun choix.',
      },
      flaggedTitle: 'Signalés pour vérification',
      flagged_one:
        "{count} élément est signalé pour vérification. Il reste signalé après la validation et peut être traité sur le web ; rien n'est modifié pour lui pour l'instant.",
      flagged_many:
        "{count} d'éléments sont signalés pour vérification. Ils restent signalés après la validation et peuvent être traités sur le web ; rien n'est modifié pour eux pour l'instant.",
      flagged_other:
        "{count} éléments sont signalés pour vérification. Ils restent signalés après la validation et peuvent être traités sur le web ; rien n'est modifié pour eux pour l'instant.",
      lost: {
        label_one: "L'équipement manquant",
        label_many: 'Les {count} équipements manquants',
        label_other: 'Les {count} équipements manquants',
        keep: "Laisser en l'état",
        markLost_one: "Marquer l'équipement manquant comme perdu",
        markLost_many: 'Marquer les {count} équipements manquants comme perdus',
        markLost_other: 'Marquer les {count} équipements manquants comme perdus',
      },
      waiting_one:
        "{count} scan est encore enregistré sur ce téléphone : il sera envoyé avant la fin de l'inventaire.",
      waiting_many:
        "{count} de scans sont encore enregistrés sur ce téléphone : ils seront envoyés avant la fin de l'inventaire.",
      waiting_other:
        "{count} scans sont encore enregistrés sur ce téléphone : ils seront envoyés avant la fin de l'inventaire.",
      note: 'Note (facultatif)',
      submit: 'Valider',
      submitHint: "Termine l'inventaire avec ces choix",
      keepOpen: 'Garder ouvert',
      keepOpenHint: "Retour au comptage ; l'inventaire reste ouvert",
      cancelAsk: "Annuler cet inventaire ? Ses comptages sont conservés, mais rien n'est appliqué.",
      cancelYes: "Oui, annuler l'inventaire",
      cancelNo: 'Non',
      cancel: "Annuler l'inventaire",
      backToList: 'Retour à la liste',
    },
    done: {
      submitted: 'Validé',
      notApplied: 'Non appliqués',
      notAppliedHelp:
        "La liste des inventaires de l'application web les indique ; ils peuvent y être corrigés.",
      savedTitle: 'Enregistré sur ce téléphone',
      completeLater:
        "Pas de connexion : l'inventaire sera terminé au retour de la connexion, après les scans en attente. Rien n'est appliqué deux fois.",
      cancelLater:
        "Pas de connexion : l'inventaire sera annulé au retour de la connexion. Rien n'est appliqué deux fois.",
    },
  },
  loans: {
    theBorrower: "L'emprunteur",
    theDevice: "L'appareil",
    quoted: '« {code} »',
    due: {
      tomorrow: 'Demain',
      inAWeek: 'Dans une semaine',
      poolDefault: 'Valeur de la réserve',
      problem: {
        choose: 'Choisissez une date de retour.',
        format: 'Saisissez la date au format AAAA-MM-JJ, par exemple 2026-12-18.',
        past: 'La date de retour ne peut pas être dans le passé.',
        tooLate: "La réserve autorise des prêts jusqu'au {date} au plus tard.",
      },
    },
    days: {
      late_one: '{count} jour de retard',
      late_many: '{count} de jours de retard',
      late_other: '{count} jours de retard',
      left_one: '{count} jour restant',
      left_many: '{count} de jours restants',
      left_other: '{count} jours restants',
    },
    badge: {
      overdue: 'En retard',
      dueToday: "À restituer aujourd'hui",
      onLoan: 'En prêt',
      dueIn_one: 'à restituer dans {count} jour',
      dueIn_many: 'à restituer dans {count} de jours',
      dueIn_other: 'à restituer dans {count} jours',
    },
    refusal: {
      failed: "{code} : l'opération a échoué.",
      forbidden:
        'Votre rôle ne permet pas les prêts. Demandez à un administrateur si vous en avez besoin.',
      tooManyLookups:
        'Trop de recherches sans résultat. Patientez quelques minutes, puis réessayez.',
      poolInactive: 'Cette réserve est désactivée et ne prête rien.',
      notEligible: '{name} ne fait pas partie des personnes auxquelles cette réserve prête.',
      borrowerInactive: '{name} : personne inactive, emprunt impossible.',
      borrowerNotFound:
        'Personne ne correspond à cet emprunteur (ou la personne se trouve en dehors de vos emplacements).',
      noDevice: "Aucun appareil de cette réserve n'est libre.",
      past: 'La date de retour ne peut pas être dans le passé.',
      tooLateWith: 'La date de retour est trop tardive : {message}.',
      tooLate: 'La date de retour dépasse ce que la réserve autorise.',
      limitNext: "{name} détient déjà le maximum d'appareils autorisé par cette réserve.",
      limit: "{code} : {name} détient déjà le maximum d'appareils autorisé par cette réserve.",
      noMatch: 'Aucun appareil ne correspond à {code}.',
      ambiguous:
        "Plusieurs appareils partagent {code}. Scannez l'étiquette ou saisissez le numéro d'inventaire.",
      notLoaner: "{code} n'est pas un équipement de prêt.",
      notInPool:
        "{code} ne fait pas partie de cette réserve de prêt. Ajoutez-le d'abord à la réserve.",
      alreadyOut: '{code} est déjà sorti.',
      notDeployableStatus:
        '{code} a le statut {status} et ne peut pas être prêté. Choisissez un autre appareil.',
      notDeployable: '{code} ne peut pas être prêté pour le moment.',
      notOnLoan: "{code} n'est pas en prêt.",
    },
    failure: {
      inFlight: {
        title: 'Toujours en cours de traitement',
        body: "Le serveur traite encore cette demande. Elle sera réessayée sous peu ; rien n'est appliqué deux fois.",
      },
      notReturned: 'Non restitué',
      notLent: 'Non prêté',
    },
    done: {
      lent: '{tag} prêté à {name}, à restituer le {due}.',
      returned: '{tag} restitué.',
      returnedLate_one: '{tag} restitué, {count} jour de retard.',
      returnedLate_many: '{tag} restitué, {count} de jours de retard.',
      returnedLate_other: '{tag} restitué, {count} jours de retard.',
    },
    summary: {
      deviceOfLabel: "l'appareil de {label}",
      lend: 'Prêter {device} à {name}',
      lendNext: 'Prêter le prochain appareil disponible de {pool} à {name}',
      return: 'Restituer {device}',
    },
    pools: {
      title: 'Réserves de prêt',
      subtitle: 'Prêts et restitutions rapides',
      bulkReturn: 'Restitution en lot : scanner les retours',
      bulkReturnHint: 'Scannez chaque appareil à son retour',
      offline: {
        title: 'Pas de connexion au serveur',
        body: "Les réserves n'ont pas pu être lues. Tirez vers le bas pour réessayer. Les retours peuvent toujours être scannés : ils sont enregistrés et envoyés au retour de la connexion.",
      },
      error: {
        title: 'Impossible de charger les réserves',
        body: 'Tirez vers le bas pour réessayer.',
      },
      loading: 'Chargement des réserves',
      empty:
        "Aucune réserve de prêt active ne vous permet de prêter. Les réserves se configurent dans l'application web (Prêts, Réserves).",
      poolLabel: '{name} : {available} disponibles, {onLoan} en prêt, {overdue} en retard',
      poolHint: 'Ouvre le prêt rapide de cette réserve',
      devices_one: '{count} appareil',
      devices_many: "{count} d'appareils",
      devices_other: '{count} appareils',
      available: 'Disponibles : {count}',
      onLoan: 'En prêt : {count}',
      overdue: 'En retard : {count}',
      lends_one: 'Prêt de {count} jour',
      lends_many: 'Prêt de {count} de jours',
      lends_other: 'Prêt de {count} jours',
      lendsMax_one: 'Prêt de {count} jour, {max} au maximum',
      lendsMax_many: 'Prêt de {count} de jours, {max} au maximum',
      lendsMax_other: 'Prêt de {count} jours, {max} au maximum',
      lendsPer_one: "Prêt de {count} jour ; jusqu'à {perPerson} par emprunteur",
      lendsPer_many: "Prêt de {count} de jours ; jusqu'à {perPerson} par emprunteur",
      lendsPer_other: "Prêt de {count} jours ; jusqu'à {perPerson} par emprunteur",
      lendsMaxPer_one:
        "Prêt de {count} jour, {max} au maximum ; jusqu'à {perPerson} par emprunteur",
      lendsMaxPer_many:
        "Prêt de {count} de jours, {max} au maximum ; jusqu'à {perPerson} par emprunteur",
      lendsMaxPer_other:
        "Prêt de {count} jours, {max} au maximum ; jusqu'à {perPerson} par emprunteur",
    },
    desk: {
      poolFallback: 'Réserve de prêt',
      bulk: 'Restitution en lot',
      session: 'Cette session',
      clear: 'Vider la liste',
      queued:
        "Pas de connexion. Enregistré, sera envoyé : {summary}. Rien n'est appliqué deux fois.",
      lookupFailed: '{device} : {problem}.',
      aDevice: 'Un appareil',
      nextDone:
        '{tag} est le prochain appareil disponible : prêté à {name}, à restituer le {due}. Remettez {tag}.',
      poolMissing: {
        title: 'Réserve introuvable',
        body: "Cette réserve n'existe pas, est désactivée ou se trouve en dehors de vos emplacements.",
      },
      mode: {
        label: 'Que faites-vous',
        lend: 'Prêt rapide',
        return: 'Restitution en lot',
      },
      borrower: {
        label: "L'emprunteur",
        hint: "Scannez le badge de l'emprunteur (ou saisissez son e-mail ou son numéro de badge), ou recherchez ci-dessous.",
        manual: 'Numéro de badge ou e-mail',
        search: 'Ou rechercher une personne',
        searchPlaceholder: 'Rechercher une personne par nom ou e-mail',
        choose: 'Choisir',
        step: "1. L'emprunteur",
        current: 'Emprunteur : {name}',
        changeHint: 'Choisir un autre emprunteur',
        licencesHint: 'Ouvre {name} et les licences détenues',
        offline:
          "Pas de connexion au serveur : l'emprunteur ne peut pas être recherché pour le moment.",
        several: "Plusieurs personnes correspondent. Choisissez l'emprunteur.",
        nobody: 'Personne ne correspond à « {code} ».',
        lookupFailed: "L'emprunteur n'a pas pu être recherché. Réessayez ou recherchez par nom.",
      },
      due: {
        label: 'Date de retour',
        hint_one: 'La réserve prête pour {count} jour. AAAA-MM-JJ.',
        hint_many: 'La réserve prête pour {count} de jours. AAAA-MM-JJ.',
        hint_other: 'La réserve prête pour {count} jours. AAAA-MM-JJ.',
        placeholder: 'AAAA-MM-JJ',
        shown: 'À restituer le {date}',
      },
      lend: {
        label: 'Scannez les appareils',
        hint: "Chaque appareil est prêté dès qu'il est scanné.",
        manual: "Numéro d'inventaire de l'appareil",
        next: 'Prêter le prochain appareil disponible',
        nextHint:
          "La réserve choisit l'appareil resté inutilisé le plus longtemps et le prête aussitôt",
      },
      return: {
        label: 'Scannez chaque appareil à son retour',
        hint: "Chaque scan restitue aussitôt l'appareil. Les problèmes sont listés ci-dessous.",
      },
      pending_one: "{count} prêt ou restitution en attente d'envoi.",
      pending_many: "{count} de prêts ou de restitutions en attente d'envoi.",
      pending_other: "{count} prêts ou restitutions en attente d'envoi.",
      out: {
        title: 'Actuellement sortis',
        noPerson: 'Non détenu par une personne',
        line: '{person} · à restituer le {date} · {status}',
        checkIn: 'Restituer',
        checkInHint: 'Restitue {tag}',
        none: "Aucun appareil de cette réserve n'est sorti.",
      },
    },
  },
  licences: {
    title: 'Licences',
    expiry: {
      expired: 'Expirée',
      soon: 'Expire bientôt',
    },
    seatsUsed_one: '{used} sur {count} poste utilisé',
    seatsUsed_many: '{used} sur {count} de postes utilisés',
    seatsUsed_other: '{used} sur {count} postes utilisés',
    pickable: {
      alreadyHolds: 'Détient déjà un poste',
      archived: 'Archivée',
      overAssigned: "Sur-attribuée : plus de postes utilisés qu'il n'y en a",
      full: 'Complète : tous les postes sont utilisés',
    },
    summary: {
      assign: 'Attribuer un poste de {licence} à {holder}',
      free: 'Libérer le poste de {licence} détenu par {holder}',
    },
    failure: {
      generic: {
        title: "Une erreur s'est produite",
        body: 'Réessayez.',
      },
      noFreeSeat: {
        title: 'Aucun poste libre',
        body: 'Tous les postes de cette licence sont utilisés.',
      },
      conflict: {
        title: "Impossible pour l'instant",
        body: 'Il détient déjà un poste de cette licence, le poste a déjà été libéré ou la licence est archivée.',
      },
      forbidden: {
        title: 'Non autorisé',
        body: "Votre rôle ne permet pas d'attribuer ou de libérer des postes de licence. Demandez à un administrateur si vous en avez besoin.",
      },
      notFound: {
        title: 'Introuvable',
        body: "Cette licence, ce poste, cet équipement ou cette personne n'existe pas ou se trouve en dehors de vos emplacements.",
      },
      changed: {
        title: 'Modifié entre-temps',
        body: "Quelqu'un l'a modifié entre-temps. La liste a été relue ; réessayez.",
      },
      unprocessable: {
        title: 'Impossible',
        body: "Le serveur n'a pas pu effectuer l'action.",
      },
    },
    undo: {
      offline:
        "Serveur injoignable : l'action n'a donc pas été annulée. Annulez-la dans l'application web si nécessaire.",
      failedWith: 'Annulation impossible : {detail}',
      noFreeSeat: 'tous les postes de cette licence sont désormais utilisés.',
      failed: 'Annulation impossible.',
      freedAgain: 'Le poste de {licence} a de nouveau été libéré.',
      givenBack: 'Le poste de {licence} a été rattribué.',
      label: 'Annuler ({seconds} s)',
      action: 'Annuler',
      hint_one: 'Vous pouvez annuler pendant {count} seconde',
      hint_many: 'Vous pouvez annuler pendant {count} de secondes',
      hint_other: 'Vous pouvez annuler pendant {count} secondes',
    },
    section: {
      sent: 'Envoyé',
      notPossible: 'Impossible',
      queueNotOpen: "La file d'attente n'est pas encore ouverte.",
      queueNotOpenRetry: "La file d'attente n'est pas encore ouverte. Réessayez.",
      savedTitle: 'Enregistré sur ce téléphone',
      savedBody: "{summary} : envoyé au retour de la connexion. Rien n'est appliqué deux fois.",
      given: {
        title: 'Poste attribué',
        body: '{licence} à {holder}.',
      },
      freed: {
        title: 'Poste libéré',
        body: '{holder} ne détient plus de poste de {licence}.',
      },
      undone: 'Annulé',
      notUndone: 'Non annulé',
      pending_one: "{count} action de licence en attente d'envoi.",
      pending_many: "{count} d'actions de licence en attente d'envoi.",
      pending_other: "{count} actions de licence en attente d'envoi.",
      loading: 'Chargement des licences',
      failed: "Les licences n'ont pas pu être lues. Tirez vers le bas pour réessayer.",
      none: 'Aucune licence',
      addHint: "Attribue à {holder} un poste d'une licence",
      since: 'depuis le {date}',
    },
    seat: {
      free: 'Libérer le poste',
      freeOf: 'Libérer le poste de {licence}',
      confirm:
        "Libérer ce poste de {licence} ? Il retourne à la licence ; l'historique le conserve.",
      freeYes: 'Oui, libérer le poste de {licence}',
    },
    add: {
      title: 'Ajouter une licence',
      close: 'Fermer',
      closeHint: 'Ferme Ajouter une licence',
      seatForAsset: "Un poste pour l'équipement {holder}",
      seatFor: 'Un poste pour {holder}',
      search: 'Rechercher des licences',
      searchPlaceholder: 'Produit, numéro de commande ou titulaire',
      searchFailed: 'Impossible de rechercher les licences. Vérifiez la connexion et réessayez.',
      searching: 'Recherche des licences',
      noMatch: 'Aucune licence ne correspond.',
      give: 'Attribuer un poste à {holder}',
      choose: 'Choisir une licence',
      giveHint: 'Attribue à {holder} un poste de {licence}',
      chooseHint: 'Choisit cette licence',
    },
  },
} as Catalogue;
