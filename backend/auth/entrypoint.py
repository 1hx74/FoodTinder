"""Старт auth: если ключа JWT нет — создаём новый и кладём в папку secrets.
Старый ключ из jwt_private.pem.test лежит в открытом репозитории, его тоже меняем."""
import hashlib
import os
import pwd
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

# отпечаток открытой части утёкшего ключа
LEAKED = "8c09396d16baa870653a4ffc512d2d0ce6986fd86897ea4e0181ad9503379127"


def fingerprint(key) -> str:
    der = key.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    return hashlib.sha256(der).hexdigest()


def ensure_key() -> None:
    if os.environ.get("JWT_PRIVATE_KEY_PEM"):
        return
    path = os.environ.get("JWT_PRIVATE_KEY_PATH")
    if not path:
        return
    p = Path(path)
    if p.is_dir():
        # docker создаёт папку, если файла не было при старте
        p.rmdir()
    if p.exists():
        try:
            key = serialization.load_pem_private_key(p.read_bytes(), password=None)
            if fingerprint(key) != LEAKED:
                return
            print("jwt: ключ утёк в репозиторий, генерируем новый", flush=True)
        except Exception:
            print("jwt: ключ не читается, генерируем новый", flush=True)
    else:
        print(f"jwt: ключа нет, генерируем {p}", flush=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_bytes(pem)
    os.chmod(tmp, 0o644)
    tmp.replace(p)


def main() -> None:
    ensure_key()
    user = pwd.getpwnam("appuser")
    os.setgid(user.pw_gid)
    os.setuid(user.pw_uid)
    os.execvp(sys.argv[1], sys.argv[1:])


if __name__ == "__main__":
    main()
