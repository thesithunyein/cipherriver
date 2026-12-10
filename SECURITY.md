# Security Policy

CipherRiver is a hackathon project running on the Sepolia testnet. It has not been audited and should not hold real value.

## Reporting a vulnerability

Please report security issues privately, not in a public issue:

- open a [private security advisory](https://github.com/thesithunyein/cipherriver/security/advisories/new), or
- email sithunyein.mailto@gmail.com with "CipherRiver security" in the subject.

Include the contract or file, what an attacker can do, and steps to reproduce. You should get a reply within 3 days.

## Scope

In scope:

- `contracts/contracts/CipherRiverLobby.sol` and `PokerEval.sol`: anything that leaks a hole card before showdown, lets a player act out of turn, settles a hand with values that do not match the dealt ciphertexts, or moves chips incorrectly.
- `site/chain.js`: anything that exposes a player's decrypted cards or decryption key to another party.

Out of scope:

- The Zama protocol, relayer, KMS and coprocessor themselves (report those to Zama).
- The v1 `CipherRiverTable` contract, which is kept only as a historical deployment.
- Missing action timers and the demo rebuy; these are known limits.

## Known trust assumptions

- Card values are only as private as the Zama FHEVM stack: ciphertexts are decryptable only through ACL grants, and the showdown trusts the KMS threshold signatures checked by `FHE.checkSignatures`.
- Randomness comes from `FHE.randEuint8` on the coprocessor. No additional randomness beacon is used.
- RiverBot's private key is stored in the player's browser `localStorage`. It is a throwaway wallet that only holds the Sepolia gas the player sends it.
