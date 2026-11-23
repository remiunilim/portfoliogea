#!/bin/bash
# Serveur de démonstration de Folio GEA (test.folio-gea.fr), à côté du site en ligne, qui n'est pas
# modifié : dossier /srv/folio-gea-test, utilisateur folio-gea-test, port 3201, service folio-gea-test,
# base MariaDB folio_gea_test. Il ne contient QUE des données fictives (MODE_DEMO=1) : comptes,
# portfolios, traces PDF, évaluations et rendez-vous inventés, créés au premier démarrage. La connexion
# se fait en choisissant un compte fictif (aucun mail envoyé, aucun SMTP configuré).
#
# Le code vient directement de GitHub (dépôt public, pas de clé à créer).
#
# Installation (une fois) :
#   curl -fsSL https://raw.githubusercontent.com/remiunilim/portfoliogea/demo-v2/deploy/installer-serveur-test.sh -o /tmp/installer-folio-test.sh
#   sudo bash /tmp/installer-folio-test.sh [branche]          (branche par défaut : demo-v2)
# Puis le site Apache : voir deploy/apache-folio-gea-test.conf.
#
# Ensuite :
#   sudo bash /srv/folio-gea-test/deploy/installer-serveur-test.sh --reinitialiser   remet les données fictives à neuf
#   sudo bash /srv/folio-gea-test/deploy/installer-serveur-test.sh --mettre-a-jour   dernière version de la branche suivie
#   sudo bash /srv/folio-gea-test/deploy/installer-serveur-test.sh --desinstaller    supprime tout le serveur de démonstration

set -euo pipefail
DEPOT=https://github.com/remiunilim/portfoliogea.git
TEST=/srv/folio-gea-test
UTIL=folio-gea-test
BASE=folio_gea_test
PORT=3201
ADRESSE=https://test.folio-gea.fr

[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo."; exit 1; }
git_test() { sudo -u "$UTIL" git -C "$TEST" "$@"; }

compiler() {
  echo "→ Installation des dépendances et compilation (quelques minutes)…"
  cd "$TEST"
  sudo -u "$UTIL" npm ci --no-audit --no-fund
  sudo -u "$UTIL" npm run build
}

vider_donnees() {
  echo "→ Remise à zéro des données fictives…"
  mariadb -e "DROP DATABASE IF EXISTS \`$BASE\`"
  rm -rf "$TEST/data/fichiers"
  sudo -u "$UTIL" mkdir -p "$TEST/data/fichiers"
}

# Premier appel de l'application : crée les tables et le jeu de démonstration, pour que la première
# personne qui ouvre le site n'attende pas.
amorcer() {
  echo "→ Démarrage et création des données fictives…"
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/connexion"; then
      echo "✓ Serveur de démonstration prêt : $ADRESSE (en local : http://127.0.0.1:$PORT)"
      return 0
    fi
    sleep 2
  done
  echo "✗ Le site ne répond pas : voir  sudo journalctl -u folio-gea-test -n 50"
  exit 1
}

case "${1:-}" in
  --reinitialiser)
    systemctl stop folio-gea-test
    vider_donnees
    systemctl start folio-gea-test
    amorcer
    exit 0
    ;;
  --mettre-a-jour)
    echo "→ Récupération de la dernière version (branche $(git_test rev-parse --abbrev-ref HEAD))…"
    git_test pull --ff-only
    systemctl stop folio-gea-test
    compiler
    systemctl start folio-gea-test
    amorcer
    exit 0
    ;;
  --desinstaller)
    read -r -p "Supprimer le serveur de démonstration (dossier, base, service) ? [o/N] " r
    [ "$r" = o ] || exit 0
    systemctl disable --now folio-gea-test || true
    rm -f /etc/systemd/system/folio-gea-test.service && systemctl daemon-reload
    mariadb -e "DROP DATABASE IF EXISTS \`$BASE\`; DROP USER IF EXISTS '$BASE'@'localhost';"
    rm -rf "$TEST"
    echo "Serveur de démonstration supprimé (le site Apache est à désactiver : sudo a2dissite folio-gea-test)."
    exit 0
    ;;
esac

BRANCHE="${1:-demo-v2}"

# Utilisateur système et code.
id "$UTIL" >/dev/null 2>&1 || useradd --system --home "$TEST" --shell /usr/sbin/nologin "$UTIL"
if [ ! -d "$TEST/.git" ]; then
  echo "→ Récupération de la branche $BRANCHE…"
  mkdir -p "$TEST" && chown "$UTIL:$UTIL" "$TEST"
  sudo -u "$UTIL" git clone -b "$BRANCHE" "$DEPOT" "$TEST"
fi
sudo -u "$UTIL" mkdir -p "$TEST/data/fichiers"

# Base MariaDB et réglages (.env.local), créés une seule fois : mot de passe tiré au hasard.
if [ ! -f "$TEST/.env.local" ]; then
  echo "→ Base de données et réglages…"
  MDP="$(openssl rand -hex 24)"
  mariadb -e "CREATE USER IF NOT EXISTS '$BASE'@'localhost' IDENTIFIED BY '$MDP';
              ALTER USER '$BASE'@'localhost' IDENTIFIED BY '$MDP';
              GRANT ALL PRIVILEGES ON \`$BASE\`.* TO '$BASE'@'localhost';
              FLUSH PRIVILEGES;"
  cat > "$TEST/.env.local" <<EOF
# Serveur de DÉMONSTRATION (test.folio-gea.fr) : données fictives uniquement. Créé par deploy/installer-serveur-test.sh.
DB_HOST=localhost
DB_PORT=3306
DB_USER=$BASE
DB_PASSWORD=$MDP
DB_NAME=$BASE
# Comptes fictifs + connexion en choisissant un compte (jamais sur le site réel).
MODE_DEMO=1
APP_BASE_URL=$ADRESSE
# Pas d'ADMIN_EMAIL (il empêcherait la création des comptes fictifs) ni de SMTP (aucun mail ne part).
ADMIN_EMAIL=
EMAIL_ETUDIANTS_DOMAINES=unilim.fr,etu.unilim.fr
SMTP_HOST=
SMTP_FROM=
CRON_SECRET=$(openssl rand -hex 24)
EOF
  chown "$UTIL:$UTIL" "$TEST/.env.local"
  chmod 600 "$TEST/.env.local"
fi

compiler

cp "$TEST/deploy/folio-gea-test.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable folio-gea-test
systemctl restart folio-gea-test
amorcer
echo "Reste le site Apache et le certificat : voir $TEST/deploy/apache-folio-gea-test.conf."
