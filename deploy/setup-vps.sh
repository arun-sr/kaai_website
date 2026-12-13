#!/usr/bin/env bash
# One-time preparation of a fresh Hostinger KVM VPS (Ubuntu 24.04, plain or "with Docker").
# Run as root, after adding your SSH public key in hPanel (VPS → Settings → SSH keys):
#
#   curl -fsSLO https://raw.githubusercontent.com/arun-sr/kaai_website/<branch>/deploy/setup-vps.sh
#   less setup-vps.sh            # read it first
#   bash setup-vps.sh
#
# It creates a `deploy` user that logs in with the same SSH key, turns off password and root
# logins, opens only ports 22/80/443, adds swap (the Next.js build needs memory), installs
# Docker with log rotation, and turns on automatic security updates. Safe to re-run.
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
SWAP_SIZE="${SWAP_SIZE:-4G}"

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || echo "Warning: written for Ubuntu 24.04; this is ${PRETTY_NAME:-unknown}." >&2

if [ ! -s /root/.ssh/authorized_keys ]; then
  echo "No SSH key in /root/.ssh/authorized_keys. Add one in hPanel first, or you'd be locked out." >&2
  exit 1
fi

echo "==> Packages and automatic security updates"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get -yq upgrade
apt-get -yq install git curl ufw fail2ban unattended-upgrades ca-certificates
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> User ${DEPLOY_USER}"
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$DEPLOY_USER"
fi
usermod -aG sudo "$DEPLOY_USER"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/${DEPLOY_USER}/.ssh"
install -m 600 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /root/.ssh/authorized_keys "/home/${DEPLOY_USER}/.ssh/authorized_keys"
# The account has no password, so sudo would be unusable without this.
echo "${DEPLOY_USER} ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-${DEPLOY_USER}"
chmod 440 "/etc/sudoers.d/90-${DEPLOY_USER}"

echo "==> SSH: keys only, no root login"
# sshd uses the first value it reads, and drop-ins are read in name order, so 00- wins over
# images that ship 50-cloud-init.conf with PasswordAuthentication yes.
cat > /etc/ssh/sshd_config.d/00-kaai-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sshd -t
systemctl reload ssh

echo "==> Firewall: 22, 80, 443 only"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "==> Swap (${SWAP_SIZE})"
if ! swapon --show | grep -q .; then
  fallocate -l "$SWAP_SIZE" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-swappiness.conf
  sysctl -q -p /etc/sysctl.d/90-swappiness.conf
else
  echo "Swap already present."
fi

echo "==> Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
if [ ! -f /etc/docker/daemon.json ]; then
  cat > /etc/docker/daemon.json <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }
EOF
  systemctl restart docker
else
  echo "/etc/docker/daemon.json exists; check it has log rotation (max-size 10m, max-file 5)."
fi
usermod -aG docker "$DEPLOY_USER"
docker compose version

cat <<EOF

Done. Next, from your computer:
  ssh ${DEPLOY_USER}@<VPS IP>
Keep this root session open until that works. Root login over SSH is now off.
Then continue with step 4, "Get the code", in the Hostinger deployment guide.
EOF
