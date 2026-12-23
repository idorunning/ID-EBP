#!/usr/bin/env python3
"""Decrypt an ID-EBP backup (.idebp.enc) to JSON Lines.

Usage: python3 decrypt-backup.py idebp-backup-private-key.pem 2026-12-14.idebp.enc out.jsonl
Needs: pip install cryptography

Formats
  v1 (before 14 Dec 2026): b'IDEBPBK1' | u32 len | RSA-OAEP-SHA256 wrapped AES-256 key | 12-byte IV | AES-GCM(gzip(jsonl))
  v2: b'IDEBPBK2' | u8 nKeys | nKeys x (u32 len | wrapped key)
      then frames: u8 flags (1 = final) | u32 ctLen | 12-byte IV | AES-GCM ciphertext+tag,
      AAD = b'IDEBPBK2' | u32 frame index | u8 flags. The gzip stream is the concatenated frames.
"""
import gzip, struct, sys, zlib
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

OAEP = padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)


def read_exact(f, n):
    b = f.read(n)
    if len(b) != n:
        sys.exit('backup file is truncated')
    return b


def unwrap(priv, wrapped_keys):
    for w in wrapped_keys:
        try:
            return priv.decrypt(w, OAEP)
        except ValueError:
            continue
    sys.exit('this private key cannot open this backup')


def decrypt_v1(f, priv, dst):
    n = struct.unpack('>I', read_exact(f, 4))[0]
    key = unwrap(priv, [read_exact(f, n)])
    iv = read_exact(f, 12)
    plain = gzip.decompress(AESGCM(key).decrypt(iv, f.read(), None))
    with open(dst, 'wb') as out:
        out.write(plain)
    return len(plain)


def decrypt_v2(f, priv, dst):
    count = read_exact(f, 1)[0]
    wrapped = []
    for _ in range(count):
        n = struct.unpack('>I', read_exact(f, 4))[0]
        wrapped.append(read_exact(f, n))
    aes = AESGCM(unwrap(priv, wrapped))
    gz = zlib.decompressobj(16 + zlib.MAX_WBITS)
    index, total, final = 0, 0, False
    with open(dst, 'wb') as out:
        while True:
            head = f.read(1)
            if not head:
                break
            if final:
                sys.exit('data found after the final frame')
            flags = head[0]
            n = struct.unpack('>I', read_exact(f, 4))[0]
            iv = read_exact(f, 12)
            aad = b'IDEBPBK2' + struct.pack('>I', index) + bytes([flags])
            chunk = gz.decompress(aes.decrypt(iv, read_exact(f, n), aad))
            out.write(chunk)
            total += len(chunk)
            index += 1
            final = bool(flags & 1)
        tail = gz.flush()
        out.write(tail)
        total += len(tail)
    if not final:
        sys.exit('backup file is truncated (no final frame)')
    if not gz.eof:
        sys.exit('gzip stream incomplete')
    return total


def main():
    key_path, src, dst = sys.argv[1:4]
    priv = serialization.load_pem_private_key(open(key_path, 'rb').read(), password=None)
    with open(src, 'rb') as f:
        magic = read_exact(f, 8)
        if magic == b'IDEBPBK1':
            n = decrypt_v1(f, priv, dst)
        elif magic == b'IDEBPBK2':
            n = decrypt_v2(f, priv, dst)
        else:
            sys.exit('not an ID-EBP backup file')
    print(f'decrypted {n:,} bytes to {dst}')


if __name__ == '__main__':
    main()
