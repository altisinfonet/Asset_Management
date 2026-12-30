import type { Catalogue } from './en';

/**
 * The phone's German catalogue (0.8.1, step 2 of plan decision 37): a machine draft, shown as "Deutsch (beta)" until a
 * native speaker has reviewed it. The English shape (`en.ts` and its area files) with the texts translated; a missing
 * text shows in English. Terms: docs/translations/glossary-de.md. Formal "Sie", standard German with ß.
 */
export const de: Catalogue = {
  common: {
    back: 'Zurück',
    done: 'Fertig',
    cancel: 'Abbrechen',
    retry: 'Erneut versuchen',
    retryNow: 'Jetzt erneut senden',
    change: 'Ändern',
    keep: 'Behalten',
    discard: 'Verwerfen',
    signOut: 'Abmelden',
    signOutUnsent: {
      title: 'Abmelden?',
      body_one:
        '{count} Aktion wurde noch nicht gesendet. Beim Abmelden wird sie von diesem Telefon gelöscht.',
      body_other:
        '{count} Aktionen wurden noch nicht gesendet. Beim Abmelden werden sie von diesem Telefon gelöscht.',
      confirm: 'Trotzdem abmelden',
    },
    openSettings: 'Einstellungen öffnen',
    openQueue: 'Warteschlange öffnen',
    dateTime: '{date}, {time}',
    offline: {
      title: 'Server nicht erreichbar',
      body: 'Auf diesem Telefon gespeichert; wird gesendet, sobald die Verbindung wieder besteht. Nichts wird doppelt ausgeführt.',
    },
  },
  app: {
    tabs: {
      home: 'Start',
      assets: 'Assets',
      scan: 'Scannen',
      loaners: 'Leihgeräte',
      me: 'Ich',
    },
    launch: {
      loading: '{name} wird geladen',
    },
    loading: 'Wird geladen',
    switching: {
      title: 'Organisation wird gewechselt',
    },
    update: {
      available: {
        title: 'Eine neuere Version ist verfügbar',
        body: 'Version {latest} ist erschienen; dieses Telefon hat {current}.',
        bodyExpoGo:
          'Version {latest} ist erschienen; dieses Telefon hat {current}. Laden Sie die neuere Version des Projekts in Expo Go.',
        update: 'Aktualisieren',
        notNow: 'Nicht jetzt',
        notNowHint: 'Blendet dies aus, bis eine neuere Version als {latest} erscheint',
      },
    },
  },
  auth: {
    fields: {
      email: 'E-Mail',
      password: 'Passwort',
      recoveryCode: 'Wiederherstellungscode',
    },
    signIn: {
      title: 'Anmelden',
      toServer: 'Anmeldung bei {server}',
      submit: 'Anmelden',
      or: 'oder',
      withProvider: 'Mit {provider} anmelden',
      withProviderHint:
        'Öffnet {provider} in einem sicheren Browserfenster. Melden Sie sich dort an, danach kommen Sie hierher zurück.',
      organisation: {
        title: 'Organisation auswählen',
        body: 'Diese E-Mail-Adresse gehört zu mehr als einer Organisation.',
      },
      code: {
        title: 'Zweistufige Anmeldung',
        recoveryHint:
          'Einer der Codes, die Sie beim Aktivieren der zweistufigen Anmeldung gespeichert haben. Jeder funktioniert nur einmal.',
        verify: 'Bestätigen',
        totpLabel: '6-stelliger Code',
        totpHint:
          'Aus Ihrer Authenticator-App. Er wird gesendet, sobald alle sechs Ziffern eingegeben sind.',
        checking: 'Code wird geprüft…',
        useTotp: 'Stattdessen den 6-stelligen Code verwenden',
        useRecovery: 'Wiederherstellungscode verwenden',
        startAgain: 'Nicht Sie? Neu beginnen',
        providerAccount: 'Ihr {provider}-Konto',
      },
    },
    problems: {
      generic: 'Es ist ein Fehler aufgetreten. Versuchen Sie es erneut.',
      network: 'Keine Verbindung zum Server. Prüfen Sie das Netzwerk und versuchen Sie es erneut.',
      updateRequired:
        'Dieser Server benötigt eine neuere Version der App. Aktualisieren Sie die App und melden Sie sich dann an.',
      invalidCredentials: 'E-Mail oder Passwort ist falsch.',
      tooManyAttemptsIn: 'Zu viele Versuche. Versuchen Sie es in {minutes} Min. erneut.',
      tooManyAttemptsLater: 'Zu viele Versuche. Versuchen Sie es später erneut.',
      invalidCode:
        'Dieser Code ist falsch oder wurde bereits verwendet. Geben Sie den aktuellen Code ein.',
      expired: 'Die Anmeldung hat zu lange gedauert. Beginnen Sie neu.',
      providerRefused:
        'Die Anmeldung wurde dort abgelehnt. Versuchen Sie es erneut oder melden Sie sich mit E-Mail und Passwort an.',
      invalidClient: 'Dieser Server akzeptiert diese App nicht. Prüfen Sie die Serveradresse.',
      tenantInactive:
        'Dieser Arbeitsbereich ist nicht aktiv. Wenden Sie sich an Ihren Administrator.',
      failed: 'Anmeldung fehlgeschlagen. Versuchen Sie es erneut.',
    },
    errors: {
      noConnection: 'Keine Verbindung zum Server.',
      updateRequired: 'Dieser Server benötigt eine neuere Version der App.',
      sessionChanged: 'Dieses Telefon ist jetzt bei einer anderen Organisation angemeldet.',
      signedOut: 'Nicht angemeldet.',
      startAgain: 'Beginnen Sie die Anmeldung neu.',
      unexpected: 'Der Server hat auf eine Weise geantwortet, die diese App nicht kennt.',
      serverAnswered: 'Der Server hat mit {status} geantwortet.',
    },
    notices: {
      revoked:
        'Sie wurden auf diesem Telefon abgemeldet (die Anmeldung wurde beendet, z. B. über die Seite „Sicherheit“). Melden Sie sich erneut an.',
      expired: 'Ihre Anmeldung auf diesem Telefon ist abgelaufen. Melden Sie sich erneut an.',
      reused:
        'Zu Ihrer Sicherheit wurde dieses Telefon abgemeldet (ein Anmelde-Token wurde zweimal verwendet). Melden Sie sich erneut an.',
    },
    updateRequired: {
      title: 'Update erforderlich',
      body: 'Der Server Ihrer Organisation benötigt eine neuere Version von Axemtra.',
      needed:
        'Dieses Telefon hat Version {appVersion}. Der Server benötigt Version {minVersion} oder neuer.',
      neededNoMinimum:
        'Dieses Telefon hat Version {appVersion}, die der Server nicht mehr akzeptiert.',
      queueTitle: 'Nichts geht verloren',
      queueBody_one:
        '{count} Aktion bleibt auf diesem Telefon gespeichert und wird nach dem Update gesendet.',
      queueBody_other:
        '{count} Aktionen bleiben auf diesem Telefon gespeichert und werden nach dem Update gesendet.',
      update: 'App aktualisieren',
      updateHint: 'Öffnet die Seite der App im Store',
      howTitle: 'App aktualisieren',
      expoGo:
        'Diese App läuft in Expo Go. Fordern Sie die neuere Version des Projekts an, schließen Sie Expo Go dann vollständig und öffnen Sie das Projekt erneut (oder schütteln Sie das Telefon und wählen Sie „Reload“).',
      store:
        'Installieren Sie die neuere Version von dort, wo Sie die App erhalten haben (App Store, Google Play oder Ihre Organisation), und öffnen Sie sie dann erneut.',
      checkAgain: 'Erneut prüfen',
      checkAgainHint: 'Fragt den Server erneut, welche App-Version er benötigt',
    },
    workspaceInactive: {
      title: 'Dieser Arbeitsbereich ist nicht aktiv',
      body: 'Wenden Sie sich an Ihren Administrator.',
    },
  },
  me: {
    title: 'Ich',
    signedIn: 'Angemeldet',
    thisOrganisation: 'diese Organisation',
    close: 'Schließen',
    organisation: {
      title: 'Organisation',
      switch: 'Wechseln',
      switchHint: 'Öffnet Ihre anderen Organisationen',
    },
    push: {
      title: 'Benachrichtigungen auf diesem Telefon',
      explain:
        'Erhalten Sie auf diesem Telefon eine Benachrichtigung für das, was bald Ihre Aufmerksamkeit braucht: ein an Sie ausgegebenes Asset, eine fällige oder überfällige Ausleihe, ein blockierter Upload. Wählen Sie in den Benachrichtigungseinstellungen im Web aus, welche (Spalte Telefon). Aus, bis Sie es einschalten; dann fragt das Telefon nach der Berechtigung.',
      channel: 'Axemtra',
      on: 'Ein. Sie können es hier jederzeit ausschalten.',
      denied:
        'Benachrichtigungen von Axemtra sind in den Einstellungen dieses Telefons blockiert. Erlauben Sie sie dort und schalten Sie dies dann wieder ein.',
      failed:
        'Die Benachrichtigungen konnten nicht eingeschaltet werden. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
      unsupported: {
        expoGo:
          'In Expo Go auf Android nicht verfügbar. Benachrichtigungen funktionieren in der App aus dem Store.',
        noProject: 'In dieser Testversion der App nicht verfügbar.',
        platform: 'Nur auf einem Telefon verfügbar.',
      },
    },
    timeZone: {
      title: 'Zeitzone',
      openHint: 'Öffnet die Zeitzone',
      closeHint: 'Schließt die Zeitzone',
      sameAsOrganisation: 'Wie die Organisation ({zone})',
      intro:
        'Wie Ihnen Zeiten angezeigt werden: hier, in der Web-App und in Ihren E-Mails. Fälligkeitsdaten und „heute“ richten sich nach der Zeitzone der Organisation.',
      searchLabel: 'Zeitzonen suchen',
      searchPlaceholder: 'Stadt, Region oder UTC-Versatz',
      none: 'Keine passende Zeitzone.',
      more: '{count} weitere: Geben Sie mehr vom Namen ein.',
      saveFailed: 'Speichern fehlgeschlagen. Versuchen Sie es erneut.',
      problems: {
        offline:
          'Keine Verbindung zum Server. Zum Ändern der Zeitzone ist eine Verbindung erforderlich.',
        failed: 'Speichern der Zeitzone fehlgeschlagen. Versuchen Sie es erneut.',
      },
    },
    devServer: 'Server (Entwicklung)',
    twoStep: {
      title: 'Zweistufige Anmeldung',
      on: 'Ein',
      off: 'Aus (in der Web-App aktivieren)',
    },
    scanTimings: {
      title: 'Scan-Zeiten',
      none: 'Noch keine Scans',
    },
    appearance: {
      title: 'Darstellung',
      theme: 'Design',
      themes: {
        system: 'System',
        light: 'Hell',
        dark: 'Dunkel',
      },
      accent: 'Akzentfarbe',
      accents: {
        violetPink: 'Violett-Pink',
        teal: 'Petrol',
        blue: 'Blau',
        orange: 'Orange',
        green: 'Grün',
        rose: 'Rosé',
        purple: 'Lila',
        graphite: 'Graphit',
      },
      note: 'Auf diesem Telefon gespeichert. Die Statusfarben bleiben gleich.',
    },
    about: {
      version: 'App-Version',
      updateRequired: 'Update erforderlich',
      available: '{version} verfügbar',
      privacy: {
        title: 'Datenschutzerklärung',
        notPublished: 'Noch nicht veröffentlicht',
        hint: 'Öffnet die Datenschutzerklärung im Browser',
      },
      help: {
        title: 'Hilfe und Support',
        contactTeam: 'Axemtra-Team kontaktieren',
        askAdministrator: 'Wenden Sie sich an den Administrator Ihrer Organisation',
        openHint: 'Öffnet Hilfe und Support',
        openBrowserHint: 'Öffnet die Supportseite im Browser',
      },
      deleteInfo: {
        title: 'Konto löschen',
        subtitle: 'Was gelöscht wird, was bleibt, wie lange es dauert',
        hint: 'Öffnet die Seite zur Kontolöschung im Browser',
      },
    },
    lostPhone:
      'Telefon verloren? Melden Sie es in der Web-App ab: Öffnen Sie das Menü unter Ihrem Namen und wählen Sie „Sicherheit“.',
    queued: {
      title_one: '{count} Aktion wartet auf das Senden',
      title_other: '{count} Aktionen warten auf das Senden',
    },
    switchOrganisation: {
      title: 'Organisation wechseln',
      closeHint: 'Schließt „Organisation wechseln“',
      inCurrent: 'Sie sind in {name}. Ihre anderen Organisationen:',
      others: 'Ihre anderen Organisationen:',
      blocked:
        'Senden Sie diese zuerst („Jetzt erneut senden“ in der Warteschlange oder Fehlgeschlagenes verwerfen) und wechseln Sie dann. Eine Aktion wird immer nur an die Organisation gesendet, in der sie ausgeführt wurde.',
      asksForCode: 'Fragt Ihren Authenticator-Code ab',
      chooseHint: 'Wählt {name}',
      willClear:
        'Dieses Telefon meldet sich bei {target} an. Was es von {current} anzeigt und speichert (die Scan-Zeiten, die Anzahlen auf „Start“, die laufende Inventur), wird gelöscht; auf dem Server geht nichts verloren.',
      verifyFor: 'Bestätigen für {name} mit',
      authenticatorCode: 'Authenticator-Code',
      recoveryCode: 'Wiederherstellungscode',
      codeLabel: 'Authentifizierungscode',
      codeHint: 'Der Code Ihrer Anmeldung bei {name}',
      enterCode: 'Geben Sie den Code ein.',
      confirm: 'Zu {name} wechseln',
      problems: {
        offline:
          'Keine Verbindung zum Server. Zum Wechseln der Organisation ist eine Verbindung erforderlich.',
        notFound: 'Diese Organisation ist für Sie nicht mehr verfügbar.',
        conflict: 'Sie sind bereits bei dieser Organisation angemeldet.',
        failed: 'Wechsel fehlgeschlagen. Versuchen Sie es erneut.',
        queueNotEmpty: 'Senden Sie zuerst die wartenden Aktionen und wechseln Sie dann.',
      },
    },
    deleteAccount: {
      title: 'Mein Konto löschen',
      subtitle: 'Ihr Konto in {organisation} und Ihre personenbezogenen Daten',
      openHint: 'Öffnet „Mein Konto löschen“',
      closeHint: 'Schließt „Mein Konto löschen“',
      loading: 'Es wird geladen, was gelöscht würde...',
      switchedOff:
        'Ihr Konto in {organisation} wird sofort deaktiviert; Ihre personenbezogenen Daten werden einige Tage später gelöscht.',
      keep: 'Mein Konto behalten',
      howItWorks: 'So funktioniert die Kontolöschung',
      done: {
        title: 'Ihr Konto wird gelöscht',
        body: 'Sie sind überall abgemeldet. Ihre personenbezogenen Daten werden am {date} gelöscht. Bis dahin können Sie die Löschung über den Link in der E-Mail abbrechen, die wir Ihnen gesendet haben.',
        fewDays: 'in einigen Tagen',
        others_one:
          'Wir haben Ihnen außerdem einen Link per E-Mail gesendet, um die Löschung Ihres Kontos in {count} weiteren Organisation zu bestätigen.',
        others_other:
          'Wir haben Ihnen außerdem Links per E-Mail gesendet, um die Löschung Ihrer Konten in {count} weiteren Organisationen zu bestätigen.',
      },
      deleted: {
        title: 'Was gelöscht wird',
        now: 'Sofort: Sie werden auf allen Telefonen und Browsern abgemeldet, und Ihre API-Schlüssel funktionieren nicht mehr.',
        later:
          'Nach {days} Tagen: Ihr Name, Ihre E-Mail-Adresse, Telefonnummer und weitere persönliche Angaben, Ihre Benachrichtigungen und gespeicherten Ansichten.',
      },
      kept: {
        title: 'Was ohne Ihre Angaben erhalten bleibt',
        records:
          'Die Datensätze von {organisation}: Welche Assets Sie wann hatten, Inventuren, Reparaturen und das Audit-Protokoll zeigen „Gelöschte Person“.',
        theOrganisation: 'Die Organisation',
        items_one:
          '{count} Artikel ist noch an Sie ausgegeben. Er bleibt unter „Gelöschte Person“ erfasst; Ihre Administratoren werden informiert.',
        items_other:
          '{count} Artikel sind noch an Sie ausgegeben. Sie bleiben unter „Gelöschte Person“ erfasst; Ihre Administratoren werden informiert.',
      },
      lastAdministrator: 'Sie sind der einzige Administrator von {organisation}',
      lastAdministratorBody:
        'Eine Organisation benötigt mindestens einen Administrator. Machen Sie zuerst jemand anderen zum Administrator (in der Web-App: Einstellungen > Benutzer) und löschen Sie dann Ihr Konto. Um die gesamte Organisation zu schließen, wenden Sie sich an den Support.',
      blocked:
        'Senden Sie diese zuerst („Jetzt erneut senden“ in der Warteschlange oder Fehlgeschlagenes verwerfen): Sie würden mit Ihrer Anmeldung verloren gehen.',
      confirmTitle: 'Bestätigen Sie Ihre Identität',
      passwordHint: 'Das Passwort von {email}',
      codeLabel: 'Authenticator-Code',
      codeHint: 'Der 6-stellige Code aus Ihrer Authenticator-App',
      all: 'Auch meine Konten in {organisations} löschen (wir senden Ihnen für jedes einen Link per E-Mail)',
      allLabel: 'Auch meine Konten in anderen Organisationen mit dieser E-Mail-Adresse löschen',
      enterPassword: 'Geben Sie Ihr Passwort ein.',
      enterCode: 'Geben Sie den 6-stelligen Code aus Ihrer Authenticator-App ein.',
      problems: {
        offline:
          'Keine Verbindung zum Server. Zum Löschen Ihres Kontos ist eine Verbindung erforderlich.',
        wrongPassword: 'Passwort oder Code ist falsch.',
        lastAdministrator:
          'Sie sind der einzige Administrator dieser Organisation. Machen Sie zuerst jemand anderen zum Administrator (in der Web-App: Einstellungen > Benutzer).',
        failed: 'Löschen des Kontos fehlgeschlagen. Versuchen Sie es erneut.',
      },
    },
  },
  home: {
    offline: {
      title: 'Offline',
      body: 'Server nicht erreichbar. Ihre Anmeldung bleibt erhalten; ziehen Sie nach unten oder öffnen Sie die App erneut, um es noch einmal zu versuchen.',
    },
    greeting: 'Hallo, {name}',
    identity: '{organisation} · {role}',
    role: {
      administrator: 'Administrator',
      assetManager: 'Asset-Verwalter',
      technician: 'Techniker',
      viewer: 'Betrachter',
      signedIn: 'Angemeldet',
    },
    queue: {
      none: 'Wartet auf Senden',
      hint: 'Öffnet die Warteschlange',
    },
    scopedTo: 'Beschränkt auf: {scope}',
    stocktake: {
      title: 'Inventur läuft',
      body: 'Sie haben auf diesem Telefon eine Inventur gezählt.',
      resume: 'Inventur fortsetzen',
    },
    mfa: {
      title: 'Zweistufige Anmeldung erforderlich',
      body: 'Ihre Organisation verlangt die zweistufige Anmeldung. Aktivieren Sie sie in der Web-App (Konto, Sicherheit) und melden Sie sich dann hier erneut an.',
    },
    actions: {
      title: 'Was Sie tun können',
      none: 'Ihre Rolle hat keine Aktionen vor Ort. Wenden Sie sich an einen Administrator, falls Sie sie benötigen.',
      label: '{title}, {subtitle}',
      comingIn: '{subtitle} (kommt in {arrives})',
      scan: {
        title: 'Etikett scannen',
        subtitle: 'Ein Asset über QR-Code oder Barcode suchen',
        hint: 'Öffnet den Scanner',
      },
      checkout: {
        title: 'Ausgeben',
        subtitle: 'Ein Gerät an eine Person oder einen Ort ausgeben',
        hint: 'Öffnet den Scanner; scannen Sie dann das Asset',
      },
      checkin: {
        title: 'Zurücknehmen',
        subtitle: 'Ein Gerät zurücknehmen',
        hint: 'Öffnet den Scanner; scannen Sie dann das Asset',
      },
      transfer: {
        title: 'Übergeben',
        subtitle: 'Ein Gerät direkt an jemand anderen übergeben',
        hint: 'Öffnet den Scanner; scannen Sie dann das Asset',
      },
      loaners: {
        title: 'Leihgerätepool',
        subtitle: 'Schnelle Ausleihen und Rückgaben',
        hint: 'Öffnet die Leihgerätepools',
      },
      repairs: {
        title: 'Reparaturen',
        subtitle: 'Eine Reparatur vor Ort erfassen',
        hint: 'Öffnet den Scanner; scannen Sie dann das Asset',
      },
      stocktake: {
        title: 'Inventur',
        subtitle: 'Einen Raum per Scan prüfen',
        hint: 'Öffnet die Inventuren',
      },
    },
    recent: {
      title: 'Zuletzt geändert',
      error: 'Die Assets konnten nicht geladen werden.',
      loading: 'Wird geladen…',
      empty: 'Noch keine Assets.',
      overdue: 'Überfällig',
      opensCard: 'Öffnet die Asset-Karte',
    },
    totals: {
      title: 'Assets in Ihrem Bereich',
      total_one: '{total} Asset in Ihrem Bereich',
      total_other: '{total} Assets in Ihrem Bereich',
      unknown: 'Assets in Ihrem Bereich unbekannt',
      stale: 'Zuletzt bekannte Anzahlen: Der Server ist nicht erreichbar.',
      unavailable: 'Anzahlen nicht verfügbar: Der Server ist nicht erreichbar.',
      trend: 'Letzte 12 Wochen: von {from} auf {to}',
      summary: 'Statusübersicht',
      available: 'Verfügbar',
      onLoan: 'Ausgeliehen',
      overdue: 'Überfällig',
      notDeployable: 'Nicht einsatzbereit',
      count: '{label}: {value}',
      notKnown: 'unbekannt',
    },
  },
  help: {
    title: 'Hilfe und Support',
    intro:
      'Fragen, etwas funktioniert nicht oder Abrechnung: Schreiben Sie dem Axemtra-Team. Wir antworten per E-Mail.',
    guides: {
      title: 'Anleitungen',
      subtitle: 'Schritt-für-Schritt-Hilfe auf unserer Website',
      hint: 'Öffnet die Anleitungen in Ihrem Browser',
    },
    email: {
      title: 'E-Mail an den Support',
      hint: 'Öffnet Ihre E-Mail-App',
    },
    contact: {
      title: 'Support kontaktieren',
      sentTitle: 'Gesendet: {reference}',
      sentBody:
        'Wir antworten per E-Mail an {replyTo}. Nennen Sie {reference}, wenn Sie uns erneut dazu schreiben.',
      subject: 'Betreff',
      message: 'Nachricht',
      messageHint:
        'Was Sie benötigen, in Ihren eigenen Worten. Senden Sie nie Passwörter oder Schlüssel.',
      replyTo: 'Antwort an',
      yourEmail: 'Ihre E-Mail-Adresse',
      send: 'Senden',
    },
    categories: {
      question: 'Frage',
      problem: 'Etwas funktioniert nicht',
      billing: 'Abrechnung',
      other: 'Sonstiges',
    },
    problems: {
      empty: 'Schreiben Sie Ihre Nachricht.',
      tooShort: 'Schreiben Sie mindestens {min} Zeichen, damit wir helfen können.',
      tooLong: 'Bleiben Sie unter {max} Zeichen (derzeit {length}).',
      offline: 'Server nicht erreichbar. Prüfen Sie die Verbindung und senden Sie erneut.',
      rateLimited:
        'Sie haben in der letzten Stunde mehrere Nachrichten gesendet. Versuchen Sie es später erneut oder schreiben Sie uns an {email}.',
      refused: 'Die Nachricht wurde abgelehnt. Prüfen Sie sie und senden Sie erneut.',
      failed:
        'Ihre Nachricht wurde nicht gesendet. Versuchen Sie es erneut oder schreiben Sie uns an {email}.',
    },
    lookIn: {
      title: 'Wenn wir Ihre Daten einsehen müssen',
      body: 'Um ein Problem zu untersuchen, kann der Support einen Administrator Ihrer Organisation bitten, Supportzugriff zu gewähren, in der Web-App unter Einstellungen > Supportzugriff. Ohne diesen kann niemand von unserer Seite Einsicht nehmen, und er endet von selbst.',
      note: 'Der Support nimmt nur über die Web-App Einsicht. Die Telefon-App hat keinen Supportmodus.',
    },
  },
  queue: {
    title: 'Wartet auf Senden',
    waiting_one: '{count} Aktion wartet auf Senden',
    waiting_other: '{count} Aktionen warten auf Senden',
    refused: 'abgelehnt',
    empty: {
      title: 'Nichts wartet',
      body: 'Alle Aktionen haben den Server erreicht.',
    },
    intro:
      'Diese Aktionen sind auf diesem Telefon gespeichert und werden automatisch gesendet, sobald die Verbindung wieder besteht. Erneutes Senden führt nie zu doppelter Ausführung.',
    section: 'Warteschlange · {count}',
    item: {
      savedJustNow: 'Gerade gespeichert',
      savedMinutesAgo: 'Vor {minutes} Min. gespeichert',
      savedAt: 'Gespeichert um {time}',
      photos_one: '{count} Foto',
      photos_other: '{count} Fotos',
      failed: 'Fehlgeschlagen: {title}. {body}',
      waitingBecause: 'Wartet auf Senden: {title}.',
      waiting: 'Wartet auf Senden.',
      confirmFailed: 'Diese Aktion verwerfen? Sie wurde nicht ausgeführt.',
      confirmWaiting:
        'Diese Aktion verwerfen? Falls sie den Server bereits vor dem Verbindungsabbruch erreicht hat, bleibt sie dort ausgeführt: Prüfen Sie das Asset.',
      openAsset: 'Asset öffnen',
    },
    banner: {
      failed_one: '{count} Aktion fehlgeschlagen',
      failed_other: '{count} Aktionen fehlgeschlagen',
      failedBody: '{summary}: {reason}.',
      sending_one: '{count} Aktion wird gesendet…',
      sending_other: '{count} Aktionen werden gesendet…',
      noConnection: 'Keine Verbindung',
      waitingBody: '{waiting}.',
      sent: 'Alles gesendet.',
      view: 'Anzeigen',
    },
    entry: {
      behind: {
        title: 'Wartet auf die vorherige Aktion',
        body: 'Wird gesendet, sobald die vorherige Aktion den Server erreicht hat. Nichts wird doppelt ausgeführt.',
      },
      updateRequired: {
        title: 'Wartet auf das App-Update',
        body: 'Dieser Server benötigt eine neuere Version der App. Die Aktion bleibt auf diesem Telefon gespeichert und wird nach dem Update gesendet.',
      },
    },
    note: {
      photoRejected: 'Ein Foto wurde von der Dateiprüfung abgelehnt und weggelassen.',
      photoNotUploaded: 'Ein Foto konnte nicht hochgeladen werden und wurde weggelassen.',
      photoRefused: 'Ein Foto wurde vom Server abgelehnt und weggelassen.',
    },
  },
  problems: {},
  ui: {
    searchPicker: {
      empty: 'Keine Treffer.',
      changeHint: '{label} ändern',
      remove: 'Entfernen',
      removeLabel: '{value} entfernen',
      removeHint: 'Lässt {label} leer',
      keep: '{value} behalten',
      recent: 'Zuletzt verwendet',
      recentItem: '{label}, {detail}',
      searching: 'Suche läuft',
      failed: 'Suche nicht möglich. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
    },
  },
  scan: {
    title: 'Scannen',
    subtitle: {
      lookUp: 'Asset suchen',
      checkout: 'Asset zum Ausgeben scannen',
      checkin: 'Asset zum Zurücknehmen scannen',
      transfer: 'Asset zum Übergeben scannen',
      repair: 'Asset für eine Reparatur scannen',
    },
    manual: {
      title: 'Nummer eingeben',
      intro:
        'Geben Sie die Inventarnummer (den Text unter dem Barcode) oder den Code unter dem QR-Code ein.',
      fieldLabel: 'Inventarnummer oder Etikettencode',
      lookUp: 'Suchen',
      backToCamera: 'Zurück zur Kamera',
      enterTag: 'Nummer manuell eingeben',
      enterManually: 'Manuell eingeben',
    },
    starting: 'Kamera wird gestartet',
    permission: {
      title: 'Kamerazugriff',
      intro:
        'Die Kamera liest Asset-Etiketten: QR-Codes und Barcodes. Es wird nichts aufgezeichnet oder hochgeladen.',
      blocked:
        'Der Kamerazugriff ist für diese App ausgeschaltet oder auf diesem Telefon eingeschränkt. Schalten Sie ihn in den Telefoneinstellungen ein oder geben Sie die Nummer von Hand ein.',
      denied: 'Kamerazugriff wurde nicht erlaubt.',
      allow: 'Kamera erlauben',
    },
    camera: {
      viewfinder: 'Kamerasucher',
      torch: 'Taschenlampe',
      torchHint: 'Schaltet das Licht des Telefons ein oder aus',
      lightOn: 'Licht an',
      light: 'Licht',
      lookingUp: 'Wird gesucht…',
      lookingUpLabel: 'Wird gesucht',
      point: 'Auf einen QR-Code oder Barcode richten',
      errorTitle: 'Die Kamera konnte nicht gestartet werden',
      startFailed: 'Die Kamera konnte nicht gestartet werden.',
      errorBody: '{error} Geben Sie die Nummer stattdessen von Hand ein.',
    },
    last: {
      prefix: 'Zuletzt:',
      label: 'Zuletzt: {item}, {title}',
      hint: 'Öffnet das Asset',
    },
    continuous: {
      label: 'Dauerscan',
      note: '(Kamera bleibt offen)',
      hint: 'Lässt die Kamera geöffnet und zeigt jedes Ergebnis in der Zeile „Zuletzt“',
    },
    problem: {
      createAsset: 'Asset anlegen',
      createAssetHint: 'Legt ein neues Asset mit diesem Code an',
      labelNotCreatable: '{title}. {body}',
    },
    lookup: {
      noAnswer: 'Der Server hat keine Antwort gesendet.',
      signedOut: 'Sie wurden abgemeldet. Melden Sie sich erneut an.',
      failed: 'Es ist ein Fehler aufgetreten. Versuchen Sie es erneut.',
      failedTitle: 'Die Suche ist fehlgeschlagen',
      notFound: {
        title: 'Kein Asset mit diesem Etikett',
        body: 'Nichts entspricht {code} in Ihrer Organisation und Ihren Standorten. Prüfen Sie das Etikett oder geben Sie die Nummer von Hand ein.',
      },
      ambiguous: {
        title: 'Mehrere Assets haben diese Seriennummer',
        body: 'Scannen Sie stattdessen das Asset-Etikett oder geben Sie die Inventarnummer ein.',
      },
      throttled: {
        title: 'Zu viele erfolglose Suchen',
        body: 'Warten Sie {wait} und versuchen Sie es dann erneut.',
        waitMinutes: '{minutes} Min.',
        waitFew: 'einige Minuten',
      },
      offline: {
        title: 'Keine Verbindung zum Server',
        body: 'Prüfen Sie WLAN oder mobile Daten und versuchen Sie es dann erneut.',
      },
      other: {
        accessory: 'Zubehör',
        consumable: 'Verbrauchsmaterial',
        title: '{kind}: {name}',
        accessoryBody:
          'Dieses Etikett gehört zu einem Zubehörartikel. Die App zeigt vorerst nur Assets an; öffnen Sie ihn in der Web-App.',
        consumableBody:
          'Dieses Etikett gehört zu einem Verbrauchsmaterial. Die App zeigt vorerst nur Assets an; öffnen Sie es in der Web-App.',
      },
    },
    cardAction: {
      checkin: 'Zurücknehmen',
      checkout: 'Ausgeben',
      transfer: 'Übergeben',
      openRepair: 'Reparatur erfassen',
    },
    label: {
      scanned: 'das gescannte Etikett',
      scannedStart: 'Das gescannte Etikett',
    },
    timings: {
      summary: 'Letzte {shown}: {values} ms · Median von {total}: {median} ms',
    },
    strip: {
      working: 'In Bearbeitung…',
      next: 'Auf das nächste Etikett richten',
      intro:
        'Die Kamera liest die Etiketten nacheinander. Erlauben Sie sie oder geben Sie jeden Code unten ein.',
      manualLabel: 'Nummer oder Code',
      add: 'Hinzufügen',
    },
  },
  assets: {
    title: 'Assets',
    scope: 'In Ihrem Bereich',
    overdue: 'Überfällig',
    search: {
      label: 'Assets suchen',
      placeholder: 'Nach Name, Inventarnr. oder Seriennr. suchen',
    },
    filter: {
      all: 'Alle',
      ready: 'Verfügbar',
      out: 'Ausgeliehen',
      overdue: 'Überfällig',
      repair: 'Nicht einsatzbereit',
    },
    list: {
      errorTitle: 'Die Assets konnten nicht geladen werden.',
      errorBody: 'Prüfen Sie die Verbindung und versuchen Sie es erneut.',
      rowHint: 'Öffnet die Asset-Karte',
      loading: 'Wird geladen',
      loadingMore: 'Weitere werden geladen',
      noMatch: 'Keine passenden Assets.',
      none: 'Noch keine Assets.',
    },
    card: {
      back: 'Scannen',
      backHint: 'Zurück zum Scanner',
      scanAnother: 'Weiteres Etikett scannen',
      loading: 'Asset wird geladen',
      lookingUp: 'Wird gesucht…',
      loadingValue: 'Wird geladen…',
      logRepair: 'Reparatur erfassen',
      photoOf: 'Foto von {title}',
      photoLoading: 'Foto wird geladen',
      noPhoto: 'Kein Foto',
      holder: {
        person: 'Bei',
        location: 'Ausgegeben an',
        asset: 'Teil von',
      },
      holderHidden: 'Jemand außerhalb Ihrer Sicht',
      due: 'Fällig am {date}',
      licencesOf: 'Lizenzen von {name}',
      licencesHint: 'Öffnet die Person und ihre Lizenzen',
      archived: 'Dieses Asset ist archiviert.',
      detail: {
        location: 'Standort',
        model: 'Modell',
        category: 'Kategorie',
        serial: 'Seriennr.',
        line: '{label}, {value}',
      },
      actions: 'Aktionen',
      noActions:
        'Derzeit können Sie keine Aktionen für dieses Asset ausführen. Sie können es ansehen.',
      blocked:
        'Eine Aktion für dieses Asset wartet auf das Senden. Senden oder verwerfen Sie sie zuerst.',
      repairAfterCheckin:
        'Um eine Reparatur zu erfassen, nehmen Sie das Asset zuerst zurück: Die Rücknahme bietet „Reparatur erfassen“ an.',
      repairs: {
        title: 'Reparaturen',
        reported: 'Gemeldet am {date}',
        done: 'erledigt am {date}',
        close: 'Reparatur abschließen',
      },
      photos: {
        title: 'Fotos zur Verwahrung',
        lastCheckout: 'Letzte Ausgabe, {date}',
        lastCheckoutTo: 'Letzte Ausgabe, {date} an {who}',
        lastCheckin: 'Letzte Rücknahme, {date}',
        label: '{title}, Foto {n} von {total}',
      },
      scanNext: 'Nächstes scannen',
    },
    create: {
      title: 'Neues Asset',
      done: {
        title: 'Asset angelegt',
        uploading: 'Foto wird hochgeladen {percent} %',
        scanning: 'Das Foto wird auf Viren geprüft…',
        set: 'Foto festgelegt.',
        photoProblem: 'Das Asset wurde ohne Foto angelegt',
        open: 'Asset öffnen',
      },
      queued: {
        sent: 'Gesendet',
        sentLine: '{summary}: erledigt. Scannen Sie das Etikett, um es zu öffnen.',
        waiting:
          'Gespeichert, wird erneut versucht: {summary}. Es wird einmal angelegt, sobald die Verbindung wieder besteht.',
        photoNote:
          'Das Foto wird nicht mitgespeichert: Fügen Sie es danach über die Karte hinzu (Web-App, Bearbeiten).',
        failed: 'Fehlgeschlagen',
      },
      scannedCode: 'Gescannter Code',
      useAs: 'Gescannten Code verwenden als',
      use: {
        tag: 'Inventarnummer',
        serial: 'Seriennummer',
        none: 'Keins von beiden (Nummer wird automatisch vergeben)',
      },
      loadingCategories: 'Kategorien werden geladen',
      category: {
        label: 'Kategorie',
        placeholder: 'Kategorien suchen',
      },
      model: {
        label: 'Modell (optional)',
        placeholderOf: 'Modelle von {category} suchen',
        placeholder: 'Modelle suchen',
      },
      location: {
        label: 'Standort (optional)',
        placeholder: 'Standorte suchen',
      },
      name: 'Name (optional)',
      creating: 'Wird angelegt…',
      submit: 'Anlegen',
      newAsset: 'Neues Asset',
      summary: 'Asset anlegen ({what})',
      validation: {
        category: 'Wählen Sie eine Kategorie.',
        tag: 'Eine Inventarnummer hat 1 bis {max} Zeichen ohne Leerzeichen. Verwenden Sie den Code stattdessen als Seriennummer.',
        name: 'Höchstens {max} Zeichen.',
        field: 'Prüfen Sie dieses Feld.',
      },
      labelNotCreatable: {
        title: 'Mit diesem Etikett kann kein neues Asset angelegt werden',
        body: 'Es ist ein Axemtra-Etikett, dessen Code vom Server für ein bestimmtes Asset erzeugt wurde. Legen Sie das Asset in der Web-App an und drucken Sie ein neues Etikett, oder scannen Sie den Barcode des Geräts selbst.',
      },
      photo: {
        rejected: 'Das Foto wurde von der Dateiprüfung abgelehnt.',
        tooLong:
          'Die Virenprüfung hat zu lange gedauert. Das Foto liegt bei den Dateien des Assets; legen Sie es in der Web-App als Foto fest.',
        failedWith:
          'Das Foto konnte nicht festgelegt werden: {error}. Fügen Sie es in der Web-App über „Bearbeiten“ hinzu.',
        failed:
          'Das Foto konnte nicht festgelegt werden. Fügen Sie es in der Web-App über „Bearbeiten“ hinzu.',
      },
      failure: {
        generic: {
          title: 'Es ist ein Fehler aufgetreten',
          body: 'Versuchen Sie es erneut.',
        },
        inFlight: {
          title: 'Wird noch verarbeitet',
          body: 'Der Server bearbeitet diese Anfrage noch. Sie wird in Kürze erneut versucht; nichts wird doppelt ausgeführt.',
        },
        tagTaken: {
          title: 'Diese Nummer ist vergeben',
          body: 'Ein anderes Asset Ihrer Organisation hat bereits diese Inventarnummer. Verwenden Sie den Code als Seriennummer oder lassen Sie die Nummer automatisch vergeben.',
        },
        forbidden: {
          title: 'Nicht erlaubt',
          body: 'Ihre Rolle kann keine Assets anlegen. Wenden Sie sich an einen Asset-Verwalter oder Administrator.',
        },
        notFound: {
          title: 'Nicht gefunden',
          body: 'Kategorie, Modell oder Standort existiert nicht mehr oder liegt außerhalb Ihrer Standorte.',
        },
        invalid: {
          title: 'Formular prüfen',
          body: 'Einige Felder müssen überprüft werden.',
        },
        signedOut: {
          title: 'Abgemeldet',
          body: 'Ihre Anmeldung ist abgelaufen. Melden Sie sich erneut an.',
        },
        server: {
          title: 'Der Server konnte dies nicht ausführen',
          body: 'Er hat mit {status} geantwortet. Versuchen Sie es erneut; nichts wird doppelt ausgeführt.',
        },
      },
    },
  },
  repairs: {
    title: {
      open: 'Reparatur erfassen',
      close: 'Reparatur abschließen',
    },
    done: {
      logged: 'Reparatur erfasst',
      closed: 'Reparatur abgeschlossen',
      loggedFor: 'Reparatur für {tag} erfasst.',
      closedLine: 'Die Reparatur von {tag} ist abgeschlossen.',
      scanning: 'Das Foto wird auf Viren geprüft; es wird angezeigt, sobald es sauber ist.',
    },
    queued: {
      sent: 'Gesendet',
      sentLine: '{summary}: erledigt.',
      failed: 'Fehlgeschlagen',
      waiting:
        'Gespeichert, wird erneut versucht: {summary}. Wird gesendet, sobald die Verbindung wieder besteht; nichts wird doppelt ausgeführt.',
    },
    loading: 'Wird geladen',
    offline: {
      title: 'Keine Verbindung zum Server',
      close:
        'Eine Reparatur wird mit ihrer neuesten Version abgeschlossen, dafür ist eine Verbindung erforderlich. Versuchen Sie es erneut, sobald sie wieder besteht.',
      open: 'Öffnen Sie das Asset erneut, sobald die Verbindung wieder besteht.',
    },
    missing: {
      title: 'Konnte nicht geöffnet werden',
      body: 'Das Asset oder die Reparatur wurde möglicherweise entfernt oder liegt außerhalb Ihrer Standorte.',
    },
    status: 'Status: {name}',
    summary: '{title} · gemeldet am {date}',
    summaryQuoted: '{title} · gemeldet am {date} · Angebot {cost}',
    notPossible: {
      title: 'Derzeit nicht möglich',
      checkedOut:
        '{tag} ist an {name} ausgegeben. Nehmen Sie es zuerst zurück; die Rücknahme bietet „Reparatur erfassen“ an.',
      cannot:
        'Für dieses Asset kann in seinem aktuellen Zustand oder mit Ihrer Rolle keine Reparatur eröffnet werden.',
      back: 'Zurück zur Karte',
    },
    form: {
      date: 'Datum',
      finishedOn: 'Abgeschlossen am',
      dateHint: 'JJJJ-MM-TT',
      today: 'Heute',
      yesterday: 'Gestern',
      what: 'Was ist passiert',
      whatHint: 'Zum Beispiel „Display gesprungen, austauschen“.',
      details: 'Details (optional)',
      resolution: 'Was gemacht wurde (optional)',
      quotedCost: 'Angebotene Kosten (optional)',
      finalCost: 'Endgültige Kosten (optional)',
      costHint: 'In {currency}.',
      costHintOpen: 'In {currency}. Sie können den Betrag beim Abschließen der Reparatur ändern.',
      statusWhile: 'Asset-Status während der Reparatur',
      keepStatus: 'Aktuellen Status beibehalten',
      statusWhenDone: 'Asset-Status nach Abschluss',
      statusBefore: 'Der vorherige Status',
      waitingPhoto: 'Warten auf das Foto',
      saving: 'Wird gespeichert…',
      save: 'Speichern',
      close: 'Reparatur abschließen',
    },
    statusLabel: {
      open: 'Offen',
      in_progress: 'In Bearbeitung',
      completed: 'Erledigt',
      cancelled: 'Abgebrochen',
    },
    kind: {
      repair: 'Reparatur',
      maintenance: 'Wartung',
      inspection: 'Prüfung',
      upgrade: 'Aufrüstung',
    },
    money: '{currency} {amount}',
    summaryOpen: 'Reparatur für {tag} erfassen: {title}',
    summaryClose: 'Reparatur von {tag} abschließen: {title}',
    validation: {
      chooseDate: 'Wählen Sie ein Datum.',
      dateFormat: 'Geben Sie das Datum als JJJJ-MM-TT ein, z. B. 2026-12-02.',
      future: 'Das Datum darf nicht in der Zukunft liegen.',
      beforeReported: 'Das Datum darf nicht vor der Meldung der Reparatur liegen.',
      describe: 'Beschreiben Sie, was zu tun ist.',
      atMost: 'Höchstens {max} Zeichen.',
      amount: 'Geben Sie einen Betrag ein, z. B. {example}.',
      amountAmbiguous:
        'Dieser Betrag lässt sich auf zwei Arten lesen. Schreiben Sie ihn wie {example}.',
      amountDecimals_one: 'Beträge in {currency} haben höchstens {count} Nachkommastelle.',
      amountDecimals_other: 'Beträge in {currency} haben höchstens {count} Nachkommastellen.',
      amountNoDecimals: 'Beträge in {currency} haben keine Nachkommastellen.',
      field: 'Prüfen Sie dieses Feld.',
    },
    failure: {
      generic: {
        title: 'Es ist ein Fehler aufgetreten',
        body: 'Versuchen Sie es erneut.',
      },
      inFlight: {
        title: 'Wird noch verarbeitet',
        body: 'Der Server bearbeitet diese Anfrage noch. Sie wird in Kürze erneut versucht; nichts wird doppelt ausgeführt.',
      },
      checkedOut: {
        title: 'Ausgegeben',
        body: 'Das Asset ist ausgegeben. Nehmen Sie es zuerst zurück; die Rücknahme bietet „Reparatur erfassen“ an.',
      },
      changed: {
        title: 'Diese Reparatur wurde geändert',
        body: 'Jemand hat die Reparatur geändert, nachdem Sie sie geöffnet hatten. Sie wurde neu geladen; prüfen Sie sie und versuchen Sie es erneut.',
      },
      notPossible: {
        title: 'Derzeit nicht möglich',
        body: 'Die Reparatur oder das Asset wurde geändert.',
      },
      forbidden: {
        title: 'Nicht erlaubt',
        body: 'Ihre Rolle erlaubt keine Reparaturen. Wenden Sie sich an einen Administrator, falls Sie dies benötigen.',
      },
      notFound: {
        title: 'Nicht gefunden',
        body: 'Dieses Asset oder diese Reparatur existiert nicht oder liegt außerhalb Ihrer Standorte.',
      },
      invalid: {
        title: 'Formular prüfen',
        body: 'Einige Felder müssen überprüft werden.',
      },
      signedOut: {
        title: 'Abgemeldet',
        body: 'Ihre Anmeldung ist abgelaufen. Melden Sie sich erneut an.',
      },
      server: {
        title: 'Der Server konnte dies nicht ausführen',
        body: 'Er hat mit {status} geantwortet. Versuchen Sie es erneut; nichts wird doppelt ausgeführt.',
      },
    },
  },
  custody: {
    titles: {
      checkout: 'Ausgeben',
      checkin: 'Zurücknehmen',
      transfer: 'Übergeben',
    },
    sending: {
      checkout: 'Wird ausgegeben…',
      checkin: 'Wird zurückgenommen…',
      transfer: 'Wird übergeben…',
    },
    doneTitle: {
      checkout: 'Ausgegeben',
      checkin: 'Zurückgenommen',
      transfer: 'Übergeben',
    },
    describe: {
      checkout: '{tag} ausgeben',
      checkoutTo: '{tag} an {target} ausgeben',
      checkin: '{tag} zurücknehmen',
      transfer: '{tag} übergeben',
      transferTo: '{tag} an {target} übergeben',
    },
    condition: {
      label: 'Zustand',
      notRecorded: 'Nicht erfasst',
      good: 'Gut',
      fair: 'Mittel',
      poor: 'Schlecht',
      damaged: 'Beschädigt',
    },
    presets: {
      tomorrow: 'Morgen',
      inAWeek: 'In einer Woche',
      inAMonth: 'In einem Monat',
      noDate: 'Kein Datum',
    },
    validation: {
      dateFormat: 'Geben Sie das Datum als JJJJ-MM-TT ein, z. B. 2026-12-18.',
      datePast: 'Das Datum darf nicht in der Vergangenheit liegen.',
      maxCharacters: 'Höchstens {max} Zeichen.',
      chooseTarget: 'Wählen Sie aus, an wen oder wohin es geht.',
      alreadyThere: 'Es ist bereits dort. Wählen Sie eine andere Person oder einen anderen Ort.',
      checkField: 'Prüfen Sie dieses Feld.',
    },
    failure: {
      generic: {
        title: 'Es ist ein Fehler aufgetreten',
        body: 'Versuchen Sie es erneut.',
      },
      alreadyCheckedOut: {
        title: 'Bereits ausgegeben',
        body: 'Dieses Asset ist bereits ausgegeben. Die Karte zeigt den aktuellen Zustand; nehmen Sie es zuerst zurück.',
        bodyTo:
          'Dieses Asset ist bereits an {holder} ausgegeben. Die Karte zeigt den aktuellen Zustand; nehmen Sie es zuerst zurück.',
      },
      notCheckedOut: {
        title: 'Nicht ausgegeben',
        body: 'Dieses Asset wurde bereits zurückgegeben. Die Karte zeigt den aktuellen Zustand.',
      },
      notDeployable: {
        title: 'Ausgabe nicht möglich',
        body: 'Das Asset ist nicht in einem Zustand, der eine Ausgabe erlaubt (z. B. in Reparatur, verloren oder ausstehend). Die Karte zeigt den aktuellen Status.',
      },
      inFlight: {
        title: 'Wird noch verarbeitet',
        body: 'Der Server bearbeitet diese Anfrage noch. Sie wird in Kürze erneut versucht; nichts wird doppelt ausgeführt.',
      },
      keyReuse: {
        title: 'Senden nicht möglich',
        body: 'Diese Anfrage wurde nach dem ersten Senden geändert. Starten Sie die Aktion neu.',
      },
      changed: {
        title: 'Dieses Asset wurde geändert',
        body: 'Jemand hat dieses Asset geändert, nachdem Sie es geöffnet hatten. Es wurde neu geladen; prüfen Sie das Formular und versuchen Sie es erneut.',
        bodyWith:
          'Jemand hat dieses Asset geändert, nachdem Sie es geöffnet hatten (es ist jetzt bei {holder}). Es wurde neu geladen; prüfen Sie das Formular und versuchen Sie es erneut.',
      },
      conflict: {
        title: 'Derzeit nicht möglich',
        body: 'Das Asset ist nicht in einem Zustand, der dies erlaubt.',
      },
      forbidden: {
        title: 'Nicht erlaubt',
        body: 'Ihre Rolle erlaubt diese Aktion nicht. Wenden Sie sich an einen Administrator, falls Sie sie benötigen.',
      },
      notFound: {
        title: 'Nicht gefunden',
        body: 'Dieses Asset (oder die gewählte Person bzw. der gewählte Ort) existiert nicht oder liegt außerhalb Ihrer Standorte.',
      },
      invalid: {
        title: 'Formular prüfen',
        body: 'Einige Felder müssen überprüft werden.',
      },
      signedOut: {
        title: 'Abgemeldet',
        body: 'Ihre Anmeldung ist abgelaufen. Melden Sie sich erneut an.',
      },
      tooMany: {
        title: 'Zu viele Anfragen',
        body: 'Warten Sie einen Moment und versuchen Sie es dann erneut.',
      },
      server: {
        title: 'Der Server konnte dies nicht ausführen',
        body: 'Er hat mit {status} geantwortet. Versuchen Sie es erneut; nichts wird doppelt ausgeführt.',
        bodyWithRequest:
          'Er hat mit {status} geantwortet. Versuchen Sie es erneut; nichts wird doppelt ausgeführt. Anfrage {requestId}.',
      },
    },
    undo: {
      network:
        'Server nicht erreichbar, daher wurde {tag} nicht rückgängig gemacht. Machen Sie es bei Bedarf in der Web-App rückgängig.',
      changed: '{tag} wurde inzwischen geändert, daher kann dies nicht rückgängig gemacht werden.',
      expired: 'Zu spät, um {tag} rückgängig zu machen.',
      withDetail: '{tag} konnte nicht rückgängig gemacht werden: {detail}',
      failed: '{tag} konnte nicht rückgängig gemacht werden.',
      button: 'Rückgängig ({seconds} s)',
      hint: 'Sie können dies {seconds} Sekunden lang rückgängig machen',
    },
    timeout: 'Der Server hat nicht rechtzeitig geantwortet.',
    form: {
      loadOffline: {
        title: 'Keine Verbindung zum Server',
        body: 'Öffnen Sie das Asset über seine Karte, sobald die Verbindung wieder besteht.',
      },
      loadMissing: {
        title: 'Asset konnte nicht geöffnet werden',
        body: 'Es wurde möglicherweise entfernt oder liegt außerhalb Ihrer Standorte. Gehen Sie zurück und scannen Sie es erneut.',
      },
      loading: 'Wird geladen…',
      loadingLabel: 'Asset wird geladen',
      stale: {
        title: 'Offline',
        body: 'Das Asset konnte nicht erneut gelesen werden. Die Aktion ist gespeichert und wird gesendet, sobald die Verbindung wieder besteht.',
      },
      from: 'Von {name}',
      currentLocation: 'Aktueller Standort',
      notAllowed: {
        title: 'Derzeit nicht möglich',
        body: '{action} ist für dieses Asset in seinem aktuellen Zustand oder für Ihre Rolle nicht möglich.',
        back: 'Zurück zur Karte',
      },
      openRepair: {
        title: 'Offene Reparatur',
        body: 'Für dieses Asset gibt es eine offene Reparatur (erfasst am {date}: {title}). Trotzdem ausgeben?',
      },
      targetTypes: {
        person: 'Person',
        location: 'Standort',
        asset: 'Asset',
      },
      targetSearch: {
        person: 'Personen nach Name oder E-Mail suchen',
        location: 'Standorte suchen',
        asset: 'Nach Inventarnr. oder Name suchen',
      },
      checkoutTo: 'Ausgeben an',
      transferTo: 'Übergeben an',
      expectedReturn: {
        label: 'Erwartete Rückgabe (optional)',
        hint: 'JJJJ-MM-TT; leer lassen, wenn es kein Fälligkeitsdatum gibt.',
        placeholder: 'JJJJ-MM-TT',
        due: 'Fällig am {date}',
      },
      notes: 'Notizen (optional)',
      statusAfterCheckout: 'Status nach der Ausgabe',
      statusAfterCheckin: 'Status nach der Rücknahme',
      statusDefault: 'Standard',
      statusDefaultReady: 'Standard (bereit)',
      locationNow: 'Aktueller Standort',
      searchLocations: 'Standorte suchen',
      physicalDestination: {
        label: 'Physisches Ziel (optional)',
        placeholder: 'Nur wenn es vom Ort des neuen Besitzers abweicht',
      },
      reason: 'Grund (optional)',
      waitingForPhoto: 'Warten auf das Foto',
      repairHint: {
        title: 'Reparatur nötig?',
        withRepairs:
          'Nehmen Sie es hier zurück und tippen Sie dann im nächsten Bildschirm auf „Reparatur erfassen“: Die Reparatur kann es in einen Status wie „In Reparatur“ versetzen.',
        withoutRepairs:
          'Nehmen Sie es hier zurück (wählen Sie einen Status wie „In Reparatur“, falls Ihre Organisation einen hat). Jemand, der Reparaturen verwaltet, kann die Reparatur erfassen.',
      },
    },
    done: {
      success: 'Erfolgreich',
      undone: 'Rückgängig gemacht',
      backAsWas: '{tag} ist wieder wie vorher.',
      back: '{tag} ist zurück.',
      due: 'Fällig am {date}',
      statusAfter: {
        checkout: 'Status nach der Ausgabe: {status}',
        checkin: 'Status nach der Rücknahme: {status}',
        transfer: 'Status nach der Übergabe: {status}',
      },
      scanning: 'Das Foto wird auf Viren geprüft; es erscheint im Verlauf, sobald es sauber ist.',
      logRepair: 'Reparatur erfassen',
      logRepairHint: 'Öffnet das Reparaturformular für dieses Asset',
      scanNext: 'Nächstes scannen',
    },
    queued: {
      sentTitle: 'Gesendet',
      sent: '{summary}: erledigt.',
      failedTitle: 'Fehlgeschlagen',
      saved:
        'Gespeichert, wird erneut versucht: {summary}. Wird gesendet, sobald die Verbindung wieder besteht; nichts wird doppelt ausgeführt.',
    },
    person: {
      fallbackName: 'Person',
      noLicences: 'Ihre Rolle zeigt keine Lizenzen an.',
    },
    receipt: {
      ask: '{name} um Bestätigung bitten',
      earlierReport: 'Frühere Meldung: „{comment}“',
      settingUnknown:
        'Die Einstellung Ihrer Organisation konnte nicht gelesen werden. Setzen Sie das Häkchen, um {name} um Bestätigung zu bitten.',
      emailed: 'Wir haben {name} einen Link per E-Mail geschickt.',
      noEmail: '{name} hat keine E-Mail-Adresse.',
      confirmNow: '{name} jetzt bestätigen lassen',
      afterSend: 'Sie können bestätigen, sobald dies gesendet wurde',
      waiting: 'Wartet auf Bestätigung',
      reported: 'Von {name} als nicht richtig gemeldet',
      sortedBy: 'Geklärt von {user}, {date}',
      confirmHere: 'An diesem Bildschirm bestätigen',
    },
    handOver: {
      title: 'An diesem Bildschirm bestätigen',
      giving: '{staff} übergibt Ihnen {tag}',
      received: 'Ich habe {tag} erhalten',
      yourName: 'Ihr Name',
      confirm: 'Bestätigen',
      notRight: 'Das stimmt nicht',
      whatsWrong: 'Was stimmt nicht?',
      counter: '{used} / {max}',
      send: 'Senden',
      recordedWith: 'Dies wird mit dem Konto von {staff} erfasst.',
      thankYou: 'Vielen Dank',
      thankYouText: 'Ihre Antwort wurde erfasst.',
      back: 'Zurück zum Asset',
      confirmed: 'Diese Übergabe ist bereits bestätigt.',
      sorted: 'Diese Meldung wurde bereits als geklärt markiert.',
      ended: 'Diese Übergabe ist beendet.',
      notAllowed:
        'Zum Erfassen einer Bestätigung brauchen Sie die Berechtigung, Assets auszugeben.',
      required: 'Dieses Feld ist erforderlich.',
      offline:
        'Der Server ist nicht erreichbar. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
    },
  },
  photos: {
    title: 'Fotos (optional)',
    photoN: 'Foto {n}',
    photoStatus: 'Foto {n}: {status}',
    remove: 'Entfernen',
    take: 'Foto aufnehmen',
    chooseFromGallery: 'Aus Galerie wählen',
    status: {
      preparing: 'Wird vorbereitet…',
      uploading: 'Wird hochgeladen {percent} %',
      scanning: 'Hochgeladen, wird auf Viren geprüft',
      ready: 'Bereit',
      kept: 'Wird hochgeladen und als Foto festgelegt, sobald das Asset angelegt ist',
      later: 'Keine Verbindung: wird mit der Aktion gesendet, sobald die Verbindung wieder besteht',
      rejected: 'Von der Dateiprüfung abgelehnt: wird weggelassen',
      failed: 'Hochladen nicht möglich',
      failedWith: 'Hochladen nicht möglich: {error}',
    },
    error: {
      unreadable: 'das Bild konnte nicht gelesen werden',
      storageAnswered: 'Der Dateispeicher hat mit {status} geantwortet.',
      uploadFailed: 'Das Hochladen ist fehlgeschlagen.',
      rejected: 'Das Foto wurde von der Dateiprüfung abgelehnt.',
      inFlight: 'Wird noch verarbeitet.',
    },
    camera: {
      permissionTitle: 'Kamerazugriff erforderlich',
      permissionBody:
        'Um das Asset zu fotografieren, erlauben Sie Axemtra die Verwendung der Kamera.',
      allow: 'Kamera erlauben',
      failed: 'Das Foto konnte nicht aufgenommen werden. Versuchen Sie es erneut.',
    },
  },
  stocktakes: {
    words: {
      found: 'Gefunden',
      missing: 'Fehlend',
      unexpected: 'Unerwartet',
      unknown: 'Unbekannt',
      notCounted: 'Nicht gezählt',
    },
    scope: {
      filter: 'Filter: {name}',
      savedFilter: 'Ein gespeicherter Filter',
      below: '{place} und darunter',
    },
    progress: {
      percent: '{percent} %',
      found: '{found} von {expected} gefunden',
      done: 'Erledigt',
      cancelled: 'Abgebrochen',
    },
    unknownCode: 'Unbekannter Code',
    outcome: {
      found: 'Gefunden',
      alreadyCounted: 'Bereits gezählt',
      unexpected: 'Unerwartet',
      unknown: 'Unbekannt',
    },
    scanText: {
      foundAgain: '{label} wurde bereits gezählt. Nichts geändert.',
      found: '{label} gefunden.',
      unexpectedAgain: '{label} wurde bereits als unerwartet erfasst.',
      elsewhere: '{label} wird hier nicht erwartet: Es ist in {place} erfasst.',
      noPlace: '{label} wird hier nicht erwartet: Es hat keinen erfassten Ort.',
      unknownAgain: '{label} wurde bereits als unbekannt erfasst.',
      unknownNew:
        '{label}: Kein für Sie sichtbares Asset hat dieses Etikett. Als unbekannt erfasst.',
    },
    holder: {
      anotherPlace: 'einen anderen Ort',
      anotherAsset: 'ein anderes Asset',
      someone: 'jemanden',
    },
    question: {
      checkedOut: '{label} ist an {holder} ausgegeben, wurde aber hier gefunden.',
      inPlace: '{label} ist in {place} erfasst, innerhalb dieses Orts.',
      inPlaceNoName: '{label} ist innerhalb dieses Orts erfasst.',
      elsewhere: '{label} ist in {place} erfasst.',
      noPlace: '{label} hat keinen erfassten Ort.',
    },
    lastDetail: 'ausgegeben an {holder}, hier gefunden',
    checkIn: {
      noRole: 'Ihre Rolle kann keine Assets zurücknehmen.',
      noPlace: 'Diese Inventur hat keinen Ort, an dem es zurückgenommen werden kann.',
    },
    completed: {
      summary: 'Inventur abgeschlossen: {applied}, {ignored}.',
      summaryFailed: 'Inventur abgeschlossen: {applied}, {ignored}, {failed}.',
      applied_one: '{count} Änderung angewendet',
      applied_other: '{count} Änderungen angewendet',
      ignored_one: '{count} unverändert',
      ignored_other: '{count} unverändert',
      failed_one: '{count} nicht angewendet',
      failed_other: '{count} nicht angewendet',
    },
    problems: {
      generic: {
        title: 'Es ist ein Fehler aufgetreten',
        body: 'Versuchen Sie es erneut.',
      },
      closed: {
        title: 'Inventur abgeschlossen',
        body: 'Diese Inventur wurde abgeschlossen oder abgebrochen; darin kann nichts mehr gezählt werden.',
      },
      inFlight: {
        title: 'Wird noch verarbeitet',
        body: 'Der Server bearbeitet diese Anfrage noch. Sie wird in Kürze erneut versucht; nichts wird doppelt ausgeführt.',
      },
      keyReuse: {
        title: 'Senden nicht möglich',
        body: 'Diese Anfrage wurde nach dem ersten Senden geändert. Führen Sie sie erneut aus.',
      },
      notExpected: {
        title: 'Hier nicht erwartet',
        body: 'Nur Assets, die diese Inventur erwartet, können als „Gefunden“ oder „Fehlend“ markiert werden.',
      },
      forbidden: {
        title: 'Nicht erlaubt',
        body: 'Ihre Rolle kann dies nicht. Zum Markieren als verloren oder zum Verschieben ist eine Rolle erforderlich, die Assets ändern darf; zum Zurücknehmen eine Rolle, die Assets zurücknehmen darf.',
      },
      notFound: {
        title: 'Nicht gefunden',
        body: 'Diese Inventur existiert nicht oder liegt außerhalb Ihrer Standorte.',
      },
      conflict: {
        title: 'Derzeit nicht möglich',
        body: 'Die Inventur wurde inzwischen geändert.',
      },
      changed: {
        title: 'Inzwischen geändert',
        body: 'Jemand hat diese Inventur geändert. Sie wurde neu geladen; prüfen Sie sie und versuchen Sie es erneut.',
      },
      invalid: {
        title: 'Inventur prüfen',
        body: 'Der Server konnte dies nicht annehmen.',
      },
      tooMany: {
        title: 'Zu viele unbekannte Codes',
        body: 'Warten Sie eine Minute, bevor Sie weitere Codes scannen, die keinem Asset entsprechen.',
      },
    },
    queue: {
      theStocktake: 'die Inventur',
      anAsset: 'ein Asset',
      start: 'Inventur {what} starten',
      startUnnamed: 'Neue Inventur starten',
      scan: '{code} in {stocktake} zählen',
      markFound: '{tag} in {stocktake} als gefunden markieren',
      markMissing: '{tag} in {stocktake} als fehlend markieren',
      markPending: '{tag} in {stocktake} als nicht gezählt markieren',
      flag: '{tag} in {stocktake} zur Prüfung kennzeichnen',
      clearFlag: 'Kennzeichnung von {tag} in {stocktake} entfernen',
      complete: 'Inventur {stocktake} abschließen',
      cancel: 'Inventur {stocktake} abbrechen',
    },
    decision: {
      move: 'Verschieben',
      check_in: 'Zurücknehmen',
      ignore: 'Ignoriert',
      flag: 'Gekennzeichnet',
    },
    list: {
      title: 'Inventuren',
      new: '+ Neu',
      newHint: 'Startet eine neue Inventur',
      openHint: 'Öffnet die Inventur',
      rowLabel: '{name}: {status}, {found}',
      starting_one: '{count} Inventur startet, sobald die Verbindung wieder besteht.',
      starting_other: '{count} Inventuren starten, sobald die Verbindung wieder besteht.',
      offline: {
        title: 'Keine Verbindung zum Server',
        body: 'Die Inventuren konnten nicht gelesen werden. Ziehen Sie nach unten, um es erneut zu versuchen.',
      },
      error: {
        title: 'Inventuren konnten nicht geladen werden',
        body: 'Ziehen Sie nach unten, um es erneut zu versuchen.',
      },
      loading: 'Inventuren werden geladen',
      inProgress: 'In Bearbeitung',
      noneActive: 'Derzeit wird keine Inventur gezählt. Starten Sie eine mit „+ Neu“.',
      completed: 'Abgeschlossen',
    },
    start: {
      title: 'Neue Inventur',
      by: {
        label: 'Was gezählt wird',
        place: 'Ein Ort',
        filter: 'Ein gespeicherter Filter',
      },
      place: {
        label: 'Ort',
        limitedLabel: 'Ort (Ihre Rolle ist auf bestimmte Standorte beschränkt)',
        search: 'Standorte suchen',
      },
      below: {
        label: 'Räume und Regale darunter',
        include: 'Einbeziehen',
        only: 'Nur dieser Ort',
      },
      filters: {
        loading: 'Gespeicherte Filter werden geladen…',
        none: 'Es gibt keinen gespeicherten Filter. Speichern Sie zuerst in der Web-App einen Filter der Asset-Liste.',
        label: 'Gespeicherter Filter',
        shared: '{name} (geteilt)',
      },
      name: {
        label: 'Name (optional)',
        hint: 'Standard: Ort oder Filter und heutiges Datum.',
      },
      start: 'Starten',
      startHint: 'Übernimmt jetzt die Liste der erwarteten Assets und öffnet den Zählbildschirm',
    },
    count: {
      titleFallback: 'Inventur',
      counter: {
        pending: 'Erwartet',
        found: 'Gefunden',
        missing: 'Fehlend',
        unexpected: 'Unerw.',
      },
      section: {
        pending: 'Erwartet, noch nicht gescannt',
        found: 'Gefunden',
        missing: 'Fehlend',
        unexpected: 'Unerwartet und unbekannt',
      },
      empty: {
        pending: 'Alle erwarteten Assets wurden gezählt.',
        found: 'Noch nichts gefunden.',
        missing: 'Nichts als fehlend markiert.',
        unexpected: 'Bisher nichts Unerwartetes.',
      },
      loadFailed: {
        offline: {
          title: 'Keine Verbindung zum Server',
          body: 'Die Inventur konnte nicht gelesen werden. Versuchen Sie es erneut, sobald die Verbindung wieder besteht.',
        },
        gone: {
          title: 'Inventur nicht gefunden',
          body: 'Diese Inventur existiert nicht oder liegt außerhalb Ihrer Standorte.',
        },
        error: {
          title: 'Inventur konnte nicht geladen werden',
          body: 'Versuchen Sie es erneut.',
        },
        forget: 'Auf diesem Telefon vergessen',
      },
      progressLabel: '{percent} Prozent. {line}.',
      loading: 'Inventur wird geladen',
      loadingList: 'Liste wird geladen',
      loadingMore: 'Weitere werden geladen',
      listFailed:
        'Die Liste konnte nicht gelesen werden. Scannen funktioniert weiterhin: Scans werden gespeichert und gezählt, sobald die Verbindung wieder besteht.',
      closed: {
        title: 'Diese Inventur ist abgeschlossen',
        cancelled: 'Sie wurde abgebrochen. Darin kann nichts mehr gezählt werden.',
        completed: 'Sie wurde abgeschlossen. Darin kann nichts mehr gezählt werden.',
      },
      strip: {
        label: 'Etiketten scannen',
        hint: 'Jedes Etikett wird gezählt, sobald es gelesen ist. Scannen Sie weiter.',
        manualLabel: 'Nummer oder Code',
      },
      last: {
        prefix: 'Zuletzt:',
        accessibilityLabel: 'Zuletzt: {label} {word}. {text}',
        openHint: 'Öffnet die Asset-Karte',
      },
      scan: {
        alreadySaved: 'Bereits gespeichert',
        alreadySavedText:
          '{start} ist bereits gespeichert und wird gezählt, sobald es den Server erreicht.',
        sending: 'Wird gesendet…',
        sent: '{start} gesendet.',
        saved: 'Gespeichert',
        savedText:
          'Keine Verbindung: {label} ist gespeichert und wird gezählt, sobald Sie wieder online sind.',
        failedText: '{start}: {body}',
      },
      markedLater: {
        title: 'Auf diesem Telefon gespeichert',
        body: '{label} wird markiert, sobald die Verbindung wieder besteht. Nichts wird doppelt ausgeführt.',
      },
      waiting_one:
        '{count} Scan auf diesem Telefon gespeichert: wird gezählt, sobald Sie wieder online sind.',
      waiting_other:
        '{count} Scans auf diesem Telefon gespeichert: werden gezählt, sobald Sie wieder online sind.',
      finish: 'Abschließen…',
      summary: 'Übersicht',
      finishHint: 'Zeigt vor dem Absenden, was gefunden wurde und was fehlt',
      row: {
        unknownCode: 'Kein für Sie sichtbares Asset hat diesen Code',
        checkedOutTo: 'ausgegeben an {name}',
        registeredIn: 'erfasst in {place}',
        countedBy: 'von {name}',
        choose: 'Wählen',
        byHand: 'Manuell',
        unexpected: '{label}, unerwartet',
        unexpectedDecided: '{label}, unerwartet, {decision}',
        chooseHint: 'Wählen Sie, was damit geschehen soll',
        markHint: {
          found: 'Markiert {label} als gefunden',
          missing: 'Markiert {label} als fehlend',
          pending: 'Markiert {label} als nicht gezählt',
        },
      },
    },
    sheet: {
      checkedOut: 'Ausgegeben',
      unexpected: 'Unerwartet',
      overdue: 'Überfällig',
      wasDue: 'War fällig am {date}',
      due: 'Fällig am {date}',
      chosen: 'Gewählt: {decision}',
      flagged: 'Zur Prüfung gekennzeichnet',
      thisPlace: 'diesen Ort',
      checkIn: 'Hier zurücknehmen',
      checkInHint: 'Nimmt es beim Absenden der Inventur an {place} zurück',
      move: 'An {place} verschieben',
      moveHint: 'Verschiebt es beim Absenden der Inventur hierher',
      ignore: 'Ignorieren',
      ignoreHint: 'Es bleibt dort erfasst, wo es ist',
      flag: 'Zur Prüfung kennzeichnen',
      flagHint: 'Kennzeichnet es sofort; jemand entscheidet im Web',
      openAsset: 'Asset öffnen',
      later: 'Später entscheiden',
    },
    finish: {
      beforeSubmit: 'Vor dem Absenden',
      summary: 'Übersicht',
      lineLabel: '{label}: {value}',
      notCountedYet: 'Noch nicht gezählt',
      checkedOutHere: 'Ausgegeben, hier gefunden',
      unknownCodes: 'Unbekannte Codes',
      foundElsewhere: 'An anderem Ort gefunden',
      pendingNote: 'Noch nicht gezählte Assets gelten beim Absenden der Inventur als fehlend.',
      unexpectedTitle: 'Unerwartete Assets',
      decisions: {
        move_one: '{count} hierher verschieben',
        move_other: '{count} hierher verschieben',
        checkIn_one: '{count} hier zurücknehmen',
        checkIn_other: '{count} hier zurücknehmen',
        ignore_one: '{count} ignoriert',
        ignore_other: '{count} ignoriert',
        flag_one: '{count} gekennzeichnet',
        flag_other: '{count} gekennzeichnet',
        undecided_one: '{count} ohne Entscheidung (bleibt, wo es ist)',
        undecided_other: '{count} ohne Entscheidung (bleiben, wo sie sind)',
        none: 'Keine Entscheidung.',
      },
      flaggedTitle: 'Zur Prüfung gekennzeichnet',
      flagged_one:
        '{count} Position ist zur Prüfung gekennzeichnet. Sie bleibt nach dem Absenden gekennzeichnet und kann im Web entschieden werden; jetzt wird dafür nichts geändert.',
      flagged_other:
        '{count} Positionen sind zur Prüfung gekennzeichnet. Sie bleiben nach dem Absenden gekennzeichnet und können im Web entschieden werden; jetzt wird dafür nichts geändert.',
      lost: {
        label_one: 'Das fehlende Asset',
        label_other: 'Die {count} fehlenden Assets',
        keep: 'Unverändert lassen',
        markLost_one: 'Das fehlende Asset als verloren markieren',
        markLost_other: 'Die {count} fehlenden Assets als verloren markieren',
      },
      waiting_one:
        '{count} Scan ist noch auf diesem Telefon gespeichert: Er wird vor dem Abschluss der Inventur gesendet.',
      waiting_other:
        '{count} Scans sind noch auf diesem Telefon gespeichert: Sie werden vor dem Abschluss der Inventur gesendet.',
      note: 'Notiz (optional)',
      submit: 'Absenden',
      submitHint: 'Schließt die Inventur mit diesen Entscheidungen ab',
      keepOpen: 'Offen lassen',
      keepOpenHint: 'Zurück zum Zählen; die Inventur bleibt offen',
      cancelAsk:
        'Diese Inventur abbrechen? Die Zählstände bleiben erhalten, aber nichts wird angewendet.',
      cancelYes: 'Ja, Inventur abbrechen',
      cancelNo: 'Nein',
      cancel: 'Inventur abbrechen',
      backToList: 'Zurück zur Liste',
    },
    done: {
      submitted: 'Abgesendet',
      notApplied: 'Nicht angewendet',
      notAppliedHelp:
        'Die Inventur in der Web-App listet sie auf; dort können sie korrigiert werden.',
      savedTitle: 'Auf diesem Telefon gespeichert',
      completeLater:
        'Keine Verbindung: Die Inventur wird abgeschlossen, sobald die Verbindung wieder besteht, nach den vorher wartenden Scans. Nichts wird doppelt ausgeführt.',
      cancelLater:
        'Keine Verbindung: Die Inventur wird abgebrochen, sobald die Verbindung wieder besteht. Nichts wird doppelt ausgeführt.',
    },
  },
  loans: {
    theBorrower: 'Der Entleiher',
    theDevice: 'Das Gerät',
    quoted: '„{code}“',
    due: {
      tomorrow: 'Morgen',
      inAWeek: 'In einer Woche',
      poolDefault: 'Pool-Standard',
      problem: {
        choose: 'Wählen Sie ein Fälligkeitsdatum.',
        format: 'Geben Sie das Datum als JJJJ-MM-TT ein, z. B. 2026-12-18.',
        past: 'Das Fälligkeitsdatum darf nicht in der Vergangenheit liegen.',
        tooLate: 'Der Pool erlaubt Ausleihen höchstens bis {date}.',
      },
    },
    days: {
      late_one: '{count} Tag verspätet',
      late_other: '{count} Tage verspätet',
      left_one: 'noch {count} Tag',
      left_other: 'noch {count} Tage',
    },
    badge: {
      overdue: 'Überfällig',
      dueToday: 'Heute fällig',
      onLoan: 'Ausgeliehen',
      dueIn_one: 'fällig in {count} Tag',
      dueIn_other: 'fällig in {count} Tagen',
    },
    refusal: {
      failed: '{code}: Das hat nicht funktioniert.',
      forbidden:
        'Ihre Rolle erlaubt keine Ausleihen. Wenden Sie sich an einen Administrator, falls Sie dies benötigen.',
      tooManyLookups:
        'Zu viele erfolglose Suchen. Warten Sie einige Minuten und versuchen Sie es dann erneut.',
      poolInactive: 'Dieser Pool ist ausgeschaltet und verleiht nichts.',
      notEligible: '{name} gehört nicht zu den Personen, an die dieser Pool verleiht.',
      borrowerInactive: '{name} ist inaktiv und kann nichts ausleihen.',
      borrowerNotFound:
        'Kein passender Entleiher gefunden (oder die Person liegt außerhalb Ihrer Standorte).',
      noDevice: 'Kein Gerät dieses Pools ist frei.',
      past: 'Das Fälligkeitsdatum darf nicht in der Vergangenheit liegen.',
      tooLateWith: 'Das Fälligkeitsdatum ist zu spät: {message}.',
      tooLate: 'Das Fälligkeitsdatum ist später, als der Pool erlaubt.',
      limitNext: '{name} hat bereits die höchste Anzahl an Geräten, die dieser Pool erlaubt.',
      limit: '{code}: {name} hat bereits die höchste Anzahl an Geräten, die dieser Pool erlaubt.',
      noMatch: 'Kein Gerät entspricht {code}.',
      ambiguous:
        'Mehrere Geräte teilen sich {code}. Scannen Sie das Etikett oder geben Sie die Inventarnummer ein.',
      notLoaner: '{code} ist kein Leihgerät.',
      notInPool: '{code} ist nicht in diesem Leihgerätepool. Fügen Sie es zuerst dem Pool hinzu.',
      alreadyOut: '{code} ist bereits ausgegeben.',
      notDeployableStatus:
        '{code} hat den Status {status} und kann nicht verliehen werden. Wählen Sie ein anderes Gerät.',
      notDeployable: '{code} kann derzeit nicht verliehen werden.',
      notOnLoan: '{code} ist nicht ausgeliehen.',
    },
    failure: {
      inFlight: {
        title: 'Wird noch verarbeitet',
        body: 'Der Server bearbeitet diese Anfrage noch. Sie wird in Kürze erneut versucht; nichts wird doppelt ausgeführt.',
      },
      notReturned: 'Nicht zurückgenommen',
      notLent: 'Nicht verliehen',
    },
    done: {
      lent: '{tag} an {name} verliehen, fällig am {due}.',
      returned: '{tag} zurückgegeben.',
      returnedLate_one: '{tag} zurückgegeben, {count} Tag verspätet.',
      returnedLate_other: '{tag} zurückgegeben, {count} Tage verspätet.',
    },
    summary: {
      deviceOfLabel: 'das Gerät von {label}',
      lend: '{device} an {name} verleihen',
      lendNext: 'Nächstes verfügbares Gerät aus {pool} an {name} verleihen',
      return: '{device} zurücknehmen',
    },
    pools: {
      title: 'Leihgerätepools',
      subtitle: 'Schnelle Ausleihen und Rückgaben',
      bulkReturn: 'Sammelrückgabe: Rückgaben scannen',
      bulkReturnHint: 'Scannen Sie jedes Gerät, wenn es zurückkommt',
      offline: {
        title: 'Keine Verbindung zum Server',
        body: 'Die Pools konnten nicht gelesen werden. Ziehen Sie nach unten, um es erneut zu versuchen. Rückgaben können weiterhin gescannt werden: Sie werden gespeichert und gesendet, sobald die Verbindung wieder besteht.',
      },
      error: {
        title: 'Pools konnten nicht geladen werden',
        body: 'Ziehen Sie nach unten, um es erneut zu versuchen.',
      },
      loading: 'Pools werden geladen',
      empty:
        'Es gibt keinen aktiven Leihgerätepool, aus dem Sie verleihen können. Pools werden in der Web-App eingerichtet (Leihgeräte, Pools).',
      poolLabel: '{name}: {available} verfügbar, {onLoan} ausgeliehen, {overdue} überfällig',
      poolHint: 'Öffnet die Schnellausgabe dieses Pools',
      devices_one: '{count} Gerät',
      devices_other: '{count} Geräte',
      available: 'Verfügbar {count}',
      onLoan: 'Ausgeliehen {count}',
      overdue: 'Überfällig {count}',
      lends_one: 'Verleiht für {count} Tag',
      lends_other: 'Verleiht für {count} Tage',
      lendsMax_one: 'Verleiht für {count} Tag, höchstens {max}',
      lendsMax_other: 'Verleiht für {count} Tage, höchstens {max}',
      lendsPer_one: 'Verleiht für {count} Tag; bis zu {perPerson} pro Entleiher',
      lendsPer_other: 'Verleiht für {count} Tage; bis zu {perPerson} pro Entleiher',
      lendsMaxPer_one:
        'Verleiht für {count} Tag, höchstens {max}; bis zu {perPerson} pro Entleiher',
      lendsMaxPer_other:
        'Verleiht für {count} Tage, höchstens {max}; bis zu {perPerson} pro Entleiher',
    },
    desk: {
      poolFallback: 'Leihgerätepool',
      bulk: 'Sammelrückgabe',
      session: 'Diese Sitzung',
      clear: 'Liste leeren',
      queued:
        'Keine Verbindung. Gespeichert, wird gesendet: {summary}. Nichts wird doppelt ausgeführt.',
      lookupFailed: '{device}: {problem}.',
      aDevice: 'Ein Gerät',
      nextDone:
        '{tag} ist das nächste verfügbare Gerät: an {name} verliehen, fällig am {due}. Händigen Sie {tag} aus.',
      poolMissing: {
        title: 'Pool nicht gefunden',
        body: 'Dieser Pool existiert nicht, ist ausgeschaltet oder liegt außerhalb Ihrer Standorte.',
      },
      mode: {
        label: 'Was möchten Sie tun',
        lend: 'Schnellausgabe',
        return: 'Sammelrückgabe',
      },
      borrower: {
        label: 'Der Entleiher',
        hint: 'Scannen Sie den Ausweis des Entleihers (oder geben Sie E-Mail oder Ausweisnummer ein), oder suchen Sie unten.',
        manual: 'Ausweisnummer oder E-Mail',
        search: 'Oder Personen suchen',
        searchPlaceholder: 'Personen nach Name oder E-Mail suchen',
        choose: 'Wählen',
        step: '1. Der Entleiher',
        current: 'Entleiher: {name}',
        changeHint: 'Anderen Entleiher wählen',
        licencesHint: 'Öffnet {name} und die Lizenzen der Person',
        offline: 'Keine Verbindung zum Server: Der Entleiher kann jetzt nicht gesucht werden.',
        several: 'Mehr als eine Person passt. Wählen Sie den Entleiher.',
        nobody: 'Niemand entspricht „{code}“.',
        lookupFailed:
          'Der Entleiher konnte nicht gesucht werden. Versuchen Sie es erneut oder suchen Sie nach Namen.',
      },
      due: {
        label: 'Fälligkeitsdatum',
        hint_one: 'Der Pool verleiht für {count} Tag. JJJJ-MM-TT.',
        hint_other: 'Der Pool verleiht für {count} Tage. JJJJ-MM-TT.',
        placeholder: 'JJJJ-MM-TT',
        shown: 'Fällig am {date}',
      },
      lend: {
        label: 'Geräte scannen',
        hint: 'Jedes Gerät wird verliehen, sobald es gescannt ist.',
        manual: 'Inventarnummer des Geräts',
        next: 'Nächstes verfügbares Gerät verleihen',
        nextHint: 'Der Pool wählt das am längsten unbenutzte Gerät und verleiht es sofort',
      },
      return: {
        label: 'Scannen Sie jedes Gerät, wenn es zurückkommt',
        hint: 'Jeder Scan nimmt das Gerät sofort zurück. Probleme werden unten aufgeführt.',
      },
      pending_one: '{count} Ausleihe oder Rückgabe wartet auf das Senden.',
      pending_other: '{count} Ausleihen oder Rückgaben warten auf das Senden.',
      out: {
        title: 'Derzeit verliehen',
        noPerson: 'Nicht im Besitz einer Person',
        line: '{person} · fällig am {date} · {status}',
        checkIn: 'Zurücknehmen',
        checkInHint: 'Nimmt {tag} zurück',
        none: 'Aus diesem Pool ist nichts verliehen.',
      },
    },
  },
  licences: {
    title: 'Lizenzen',
    expiry: {
      expired: 'Abgelaufen',
      soon: 'Läuft bald ab',
    },
    seatsUsed_one: '{used} von {count} Lizenzplatz belegt',
    seatsUsed_other: '{used} von {count} Lizenzplätzen belegt',
    pickable: {
      alreadyHolds: 'Hat bereits einen Lizenzplatz',
      archived: 'Archiviert',
      overAssigned: 'Überbelegt: mehr Lizenzplätze belegt als vorhanden',
      full: 'Voll: alle Lizenzplätze sind belegt',
    },
    summary: {
      assign: 'Lizenzplatz von {licence} an {holder} vergeben',
      free: 'Lizenzplatz von {licence} bei {holder} freigeben',
    },
    failure: {
      generic: {
        title: 'Es ist ein Fehler aufgetreten',
        body: 'Versuchen Sie es erneut.',
      },
      noFreeSeat: {
        title: 'Kein freier Lizenzplatz',
        body: 'Alle Lizenzplätze dieser Lizenz sind belegt.',
      },
      conflict: {
        title: 'Derzeit nicht möglich',
        body: 'Es ist bereits ein Lizenzplatz dieser Lizenz vergeben, der Lizenzplatz wurde bereits freigegeben, oder die Lizenz ist archiviert.',
      },
      forbidden: {
        title: 'Nicht erlaubt',
        body: 'Ihre Rolle erlaubt das Vergeben oder Freigeben von Lizenzplätzen nicht. Wenden Sie sich an einen Administrator, falls Sie dies benötigen.',
      },
      notFound: {
        title: 'Nicht gefunden',
        body: 'Diese Lizenz, dieser Lizenzplatz, dieses Asset oder diese Person existiert nicht oder liegt außerhalb Ihrer Standorte.',
      },
      changed: {
        title: 'Inzwischen geändert',
        body: 'Jemand hat dies inzwischen geändert. Die Liste wurde neu gelesen; versuchen Sie es erneut.',
      },
      unprocessable: {
        title: 'Nicht möglich',
        body: 'Der Server konnte dies nicht ausführen.',
      },
    },
    undo: {
      offline:
        'Server nicht erreichbar, daher wurde dies nicht rückgängig gemacht. Machen Sie es bei Bedarf in der Web-App rückgängig.',
      failedWith: 'Konnte nicht rückgängig gemacht werden: {detail}',
      noFreeSeat: 'alle Lizenzplätze dieser Lizenz sind jetzt belegt.',
      failed: 'Konnte nicht rückgängig gemacht werden.',
      freedAgain: 'Der Lizenzplatz von {licence} wurde wieder freigegeben.',
      givenBack: 'Der Lizenzplatz von {licence} wurde wieder vergeben.',
      label: 'Rückgängig ({seconds} s)',
      action: 'Rückgängig',
      hint_one: 'Sie können dies {count} Sekunde lang rückgängig machen',
      hint_other: 'Sie können dies {count} Sekunden lang rückgängig machen',
    },
    section: {
      sent: 'Gesendet',
      notPossible: 'Nicht möglich',
      queueNotOpen: 'Die Warteschlange ist noch nicht geöffnet.',
      queueNotOpenRetry: 'Die Warteschlange ist noch nicht geöffnet. Versuchen Sie es erneut.',
      savedTitle: 'Auf diesem Telefon gespeichert',
      savedBody:
        '{summary}: wird gesendet, sobald die Verbindung wieder besteht. Nichts wird doppelt ausgeführt.',
      given: {
        title: 'Lizenzplatz vergeben',
        body: '{licence} an {holder}.',
      },
      freed: {
        title: 'Lizenzplatz freigegeben',
        body: '{licence} ist nicht mehr bei {holder}.',
      },
      undone: 'Rückgängig gemacht',
      notUndone: 'Nicht rückgängig gemacht',
      pending_one: '{count} Lizenzaktion wartet auf das Senden.',
      pending_other: '{count} Lizenzaktionen warten auf das Senden.',
      loading: 'Lizenzen werden geladen',
      failed:
        'Die Lizenzen konnten nicht gelesen werden. Ziehen Sie nach unten, um es erneut zu versuchen.',
      none: 'Keine Lizenzen',
      addHint: 'Vergibt einen Lizenzplatz an {holder}',
      since: 'seit {date}',
    },
    seat: {
      free: 'Platz freigeben',
      freeOf: 'Lizenzplatz von {licence} freigeben',
      confirm:
        'Diesen Lizenzplatz von {licence} freigeben? Er geht an die Lizenz zurück; der Verlauf bleibt erhalten.',
      freeYes: 'Ja, Lizenzplatz von {licence} freigeben',
    },
    add: {
      title: 'Lizenz hinzufügen',
      close: 'Schließen',
      closeHint: 'Schließt „Lizenz hinzufügen“',
      seatForAsset: 'Ein Lizenzplatz für das Asset {holder}',
      seatFor: 'Ein Lizenzplatz für {holder}',
      search: 'Lizenzen suchen',
      searchPlaceholder: 'Produkt, Bestellnummer oder Lizenznehmer',
      searchFailed:
        'Die Lizenzen konnten nicht durchsucht werden. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
      searching: 'Lizenzen werden durchsucht',
      noMatch: 'Keine passende Lizenz.',
      give: 'Lizenzplatz an {holder} vergeben',
      choose: 'Lizenz auswählen',
      giveHint: 'Vergibt einen Lizenzplatz von {licence} an {holder}',
      chooseHint: 'Wählt diese Lizenz aus',
    },
  },
};
