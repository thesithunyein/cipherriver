// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, ebool, Impl} from "@fhevm/solidity/lib/FHE.sol";
import {FheType} from "@fhevm/solidity/lib/FheType.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title CipherRiverTable
/// @notice Two-seat confidential heads-up Texas Hold'em on Zama FHEVM.
///
/// Design notes
/// - Cards live on-chain as `euint8` ciphertexts (0..51, rank = id % 13, suit = id / 13).
/// - Hole-card decryption rights are granted to the owning seat only (plus the
///   contract itself, needed for later FHE comparisons).
/// - Board cards become publicly decryptable as each street is dealt; hole cards
///   become publicly decryptable at showdown, and the settlement instruction must
///   carry a KMS signature bundle that `FHE.checkSignatures` verifies on-chain.
/// - Chips are plaintext (standard poker table state is public); betting math is
///   therefore plaintext while card information stays encrypted.
///
/// This contract is a competition demo. It is not audited. Use at your own risk.
contract CipherRiverTable is ZamaEthereumConfig {
    // ---------------------------------------------------------------- constants

    uint64 public constant BUY_IN = 500;
    uint64 public constant SB = 5;
    uint64 public constant BB = 10;
    uint8 public constant SLOTS = 9; // 0,1 = seat0 hole | 2,3 = seat1 hole | 4..8 board

    enum Phase {
        Waiting,
        Preflop,
        Flop,
        Turn,
        River,
        Showdown,
        Settled
    }

    // ------------------------------------------------------------------- state

    address[2] public seats;
    uint64[2] public stacks;
    uint64[2] public committed; // chips this street
    uint64[2] public contributed; // chips this hand
    bool[2] public folded;
    bool[2] public acted;

    uint8 public button;
    uint8 public turn;
    uint64 public currentBet;
    uint64 public minRaise = BB;
    uint256 public handNo;

    Phase public phase;
    bool public revealed;
    uint8[9] private revealedCards;
    uint8 public publicBoardCount;

    euint8[9] private dealt;

    // ------------------------------------------------------------------ events

    event SeatJoined(uint8 seat, address player);
    event HandStarted(uint256 handNo, uint8 button);
    event Acted(uint8 seat, uint8 action, uint64 amount);
    event Street(Phase phase);
    event ShowdownReady();
    event ShowdownRevealed(uint256[9] values, uint8 winner, uint64 pot);
    event Settled(uint8 winner, uint64 pot);
    event HandVoided(uint64 refund);

    // -------------------------------------------------------------------- seats

    function createTable() external {
        require(seats[0] == address(0), "table exists");
        seats[0] = msg.sender;
        stacks[0] = BUY_IN;
        emit SeatJoined(0, msg.sender);
    }

    function joinTable() external {
        require(seats[0] != address(0), "no table");
        require(seats[1] == address(0), "table full");
        require(msg.sender != seats[0], "already seated");
        seats[1] = msg.sender;
        stacks[1] = BUY_IN;
        emit SeatJoined(1, msg.sender);
    }

    // ------------------------------------------------------------------- hands

    function startHand() external {
        _requireSeated(msg.sender);
        require(seats[0] != address(0) && seats[1] != address(0), "table not full");
        require(phase == Phase.Waiting || phase == Phase.Settled, "hand in progress");

        handNo += 1;
        button = handNo % 2 == 1 ? 0 : 1;

        // Demo-table rebuy so the game always continues.
        if (stacks[0] < BB) stacks[0] = BUY_IN;
        if (stacks[1] < BB) stacks[1] = BUY_IN;

        folded[0] = false;
        folded[1] = false;
        committed[0] = 0;
        committed[1] = 0;
        contributed[0] = 0;
        contributed[1] = 0;
        acted[0] = false;
        acted[1] = false;
        revealed = false;
        delete revealedCards;
        publicBoardCount = 0;

        _dealHoles();

        uint8 sbSeat = button;
        uint8 bbSeat = 1 - button;

        uint64 sbPost = _min64(SB, stacks[sbSeat]);
        stacks[sbSeat] -= sbPost;
        committed[sbSeat] = sbPost;
        contributed[sbSeat] = sbPost;

        uint64 bbPost = _min64(BB, stacks[bbSeat]);
        stacks[bbSeat] -= bbPost;
        committed[bbSeat] = bbPost;
        contributed[bbSeat] = bbPost;

        currentBet = committed[bbSeat];
        if (committed[sbSeat] > currentBet) currentBet = committed[sbSeat];
        minRaise = BB;
        turn = button; // small blind acts first preflop
        phase = Phase.Preflop;

        emit HandStarted(handNo, button);
        emit Street(Phase.Preflop);
    }

    /// @param action 0 = fold, 1 = check/call, 2 = raise (to `amount`), 3 = all-in
    function act(uint8 action, uint64 amount) external {
        _requireSeated(msg.sender);
        require(
            phase == Phase.Preflop || phase == Phase.Flop || phase == Phase.Turn || phase == Phase.River,
            "no betting"
        );
        uint8 seat = _seatOf(msg.sender);
        require(seat == turn, "not your turn");

        uint64 toCall = _toCall(seat);

        if (action == 0) {
            folded[seat] = true;
            acted[seat] = true;
            emit Acted(seat, 0, 0);
            _settleFold(1 - seat);
            return;
        }

        if (action == 1) {
            uint64 callPay = _min64(toCall, stacks[seat]);
            _commit(seat, callPay);
            acted[seat] = true;
            emit Acted(seat, 1, callPay);
            _proceed(seat);
            return;
        }

        uint64 maxTo = committed[seat] + stacks[seat];
        uint64 minTo = currentBet + minRaise;
        if (minTo > maxTo) minTo = maxTo;
        uint64 target = action == 3 ? maxTo : amount;
        if (target < minTo) target = minTo;
        if (target > maxTo) target = maxTo;

        if (target <= currentBet) {
            // Not a legal raise for this stack; treat as a call.
            uint64 callPay = _min64(toCall, stacks[seat]);
            _commit(seat, callPay);
            acted[seat] = true;
            emit Acted(seat, 1, callPay);
            _proceed(seat);
            return;
        }

        uint64 pay = target - committed[seat];
        committed[seat] = target;
        _commit(seat, pay);
        acted[seat] = true;
        minRaise = target - currentBet;
        currentBet = target;
        acted[1 - seat] = false;
        emit Acted(seat, action, target);
        _proceed(seat);
    }

    /// @notice Verifies the KMS-signed reveal and settles the hand on plaintext.
    /// @dev `values[i]` are the decrypted card ids for slots 0..8 (all `abi.encode`d
    ///      as uint256 by the relayer into `decryptionProof`'s payload).
    function showdown(
        uint256[9] calldata values,
        bytes calldata decryptionProof
    ) external {
        require(phase == Phase.Showdown, "not showdown");
        require(!revealed, "revealed");

        bytes32[] memory handles = new bytes32[](SLOTS);
        for (uint8 i = 0; i < SLOTS; i++) {
            handles[i] = euint8.unwrap(dealt[i]);
        }

        bytes memory encoded = abi.encode(
            values[0],
            values[1],
            values[2],
            values[3],
            values[4],
            values[5],
            values[6],
            values[7],
            values[8]
        );

        FHE.checkSignatures(handles, encoded, decryptionProof);

        bool[52] memory seen;
        for (uint8 i = 0; i < SLOTS; i++) {
            require(values[i] < 52, "bad card");
            require(!seen[values[i]], "duplicate card");
            seen[values[i]] = true;
            revealedCards[i] = uint8(values[i]);
        }
        revealed = true;

        uint8[7] memory hand0 = [
            uint8(values[0]),
            uint8(values[1]),
            uint8(values[4]),
            uint8(values[5]),
            uint8(values[6]),
            uint8(values[7]),
            uint8(values[8])
        ];
        uint8[7] memory hand1 = [
            uint8(values[2]),
            uint8(values[3]),
            uint8(values[4]),
            uint8(values[5]),
            uint8(values[6]),
            uint8(values[7]),
            uint8(values[8])
        ];

        uint32 s0 = _evaluate7(hand0);
        uint32 s1 = _evaluate7(hand1);
        uint8 winner = s0 > s1 ? 0 : s1 > s0 ? 1 : 2;

        uint64 pot = _payout(winner);
        phase = Phase.Settled;

        emit ShowdownRevealed(values, winner, pot);
        emit Settled(winner, pot);
    }

    /// @notice Escape hatch: refunds the hand if the encrypted deal produced a
    ///         duplicate card (residual probability well under 0.2%) or anything
    ///         else blocks settlement. Any seated player may call it mid-hand.
    function voidHand() external {
        _requireSeated(msg.sender);
        require(phase != Phase.Waiting && phase != Phase.Settled, "no active hand");
        uint64 refund = contributed[0] + contributed[1];
        stacks[0] += contributed[0];
        stacks[1] += contributed[1];
        contributed[0] = 0;
        contributed[1] = 0;
        committed[0] = 0;
        committed[1] = 0;
        currentBet = 0;
        phase = Phase.Settled;
        emit HandVoided(refund);
    }

    // -------------------------------------------------------------- encrypted deal

    /// @dev Dealing is split by street (holes at `startHand`, then 3/1/1 board
    ///      cards as each street opens) so every transaction stays inside gas and
    ///      HCU per-tx limits. Each slot draws six encrypted candidates from
    ///      `randEuint8(64)` — a power-of-two bound, so no expensive modular
    ///      reduction is needed — and keeps the first that is below 52 and not
    ///      already dealt (membership is one `fheIsIn` host call per candidate).
    ///      Rejection failure per slot is at most (20/64)^6, about 0.1%; the fold
    ///      fallback covers a biased residue, and the showdown duplicate check
    ///      plus `voidHand` cover the vanishing remainder. A whole-street deal
    ///      costs about 430k gas per candidate; a rem-based reduction would
    ///      exceed the per-tx HCU budget by an order of magnitude.
    function _dealHoles() internal {
        _drawCard(0);
        _drawCard(1);
        _drawCard(2);
        _drawCard(3);
        FHE.allow(dealt[0], seats[0]);
        FHE.allow(dealt[1], seats[0]);
        FHE.allow(dealt[2], seats[1]);
        FHE.allow(dealt[3], seats[1]);
    }

    uint8 internal constant CANDIDATES = 6;

    function _drawCard(uint8 slot) internal {
        euint8[CANDIDATES] memory cands;
        ebool[CANDIDATES] memory ok;
        for (uint8 j = 0; j < CANDIDATES; j++) {
            cands[j] = FHE.randEuint8(64);
            ok[j] = FHE.and(FHE.lt(cands[j], 52), FHE.not(_isIn(cands[j], slot)));
        }

        euint8 chosen = cands[0];
        ebool satisfied = ok[0];
        for (uint8 j = 1; j < CANDIDATES; j++) {
            chosen = FHE.select(satisfied, chosen, cands[j]);
            satisfied = FHE.or(satisfied, ok[j]);
        }

        euint8 foldedCard = FHE.select(FHE.lt(cands[0], 52), cands[0], FHE.sub(cands[0], 52));
        chosen = FHE.select(satisfied, chosen, foldedCard);

        dealt[slot] = chosen;
        FHE.allowThis(chosen);
    }

    function _isIn(euint8 card, uint8 upTo) internal returns (ebool) {
        if (upTo == 0) return FHE.asEbool(false);
        bytes32[] memory pool = new bytes32[](upTo);
        for (uint8 i = 0; i < upTo; i++) {
            pool[i] = euint8.unwrap(dealt[i]);
        }
        return ebool.wrap(Impl.isIn(euint8.unwrap(card), pool, FheType.Uint8));
    }

    // -------------------------------------------------------------- betting flow

    function _commit(uint8 seat, uint64 amount) internal {
        stacks[seat] -= amount;
        committed[seat] += amount;
        contributed[seat] += amount;
    }

    function _proceed(uint8 actor) internal {
        if (folded[0] || folded[1]) {
            _settleFold(folded[0] ? 1 : 0);
            return;
        }
        bool bothActed = acted[0] && acted[1];
        bool equal = committed[0] == committed[1];
        bool allIn = stacks[0] == 0 || stacks[1] == 0;
        if (bothActed && (equal || allIn)) {
            _advance();
            return;
        }
        turn = 1 - actor;
    }

    function _advance() internal {
        committed[0] = 0;
        committed[1] = 0;
        acted[0] = false;
        acted[1] = false;
        currentBet = 0;
        minRaise = BB;

        bool allIn = stacks[0] == 0 || stacks[1] == 0;
        if (phase == Phase.River || allIn) {
            _openShowdown();
            return;
        }

        if (phase == Phase.Preflop) {
            _drawCard(4);
            _drawCard(5);
            _drawCard(6);
            FHE.makePubliclyDecryptable(dealt[4]);
            FHE.makePubliclyDecryptable(dealt[5]);
            FHE.makePubliclyDecryptable(dealt[6]);
            publicBoardCount = 3;
            phase = Phase.Flop;
        } else if (phase == Phase.Flop) {
            _drawCard(7);
            FHE.makePubliclyDecryptable(dealt[7]);
            publicBoardCount = 4;
            phase = Phase.Turn;
        } else {
            _drawCard(8);
            FHE.makePubliclyDecryptable(dealt[8]);
            publicBoardCount = 5;
            phase = Phase.River;
        }
        turn = 1 - button;
        emit Street(phase);
    }

    function _openShowdown() internal {
        // Deal and expose any board cards skipped by an early all-in.
        for (uint8 i = publicBoardCount + 4; i < SLOTS; i++) {
            _drawCard(i);
            FHE.makePubliclyDecryptable(dealt[i]);
        }
        publicBoardCount = 5;
        FHE.makePubliclyDecryptable(dealt[0]);
        FHE.makePubliclyDecryptable(dealt[1]);
        FHE.makePubliclyDecryptable(dealt[2]);
        FHE.makePubliclyDecryptable(dealt[3]);
        phase = Phase.Showdown;
        emit ShowdownReady();
    }

    function _settleFold(uint8 winner) internal {
        uint64 pot = _payout(winner);
        phase = Phase.Settled;
        emit Settled(winner, pot);
    }

    /// @dev Returns the pot paid to `winner` (2 = split). Refunds any uncalled
    ///      chips to the player who put them in before awarding the matched pot.
    function _payout(uint8 winner) internal returns (uint64 pot) {
        uint64 c0 = contributed[0];
        uint64 c1 = contributed[1];
        uint64 matched = _min64(c0, c1);
        if (c0 > matched) stacks[0] += c0 - matched;
        if (c1 > matched) stacks[1] += c1 - matched;

        pot = matched * 2;
        if (winner == 2) {
            stacks[0] += matched;
            stacks[1] += matched;
        } else {
            stacks[winner] += pot;
        }

        contributed[0] = 0;
        contributed[1] = 0;
        committed[0] = 0;
        committed[1] = 0;
    }

    // -------------------------------------------------------------------- views

    /// @notice Encrypted card handles, slot order: 0,1 = seat0 hole; 2,3 = seat1
    ///         hole; 4..8 = board. Ciphertexts only — decryption goes through ACL.
    function cardHandles() external view returns (bytes32[9] memory out) {
        for (uint8 i = 0; i < SLOTS; i++) {
            out[i] = euint8.unwrap(dealt[i]);
        }
    }

    /// @notice Plaintext cards after a verified showdown (zeros before that).
    function publicCards() external view returns (uint8[9] memory) {
        return revealedCards;
    }

    /// @notice Pure helper used by tests and indexers to mirror the on-chain evaluator.
    function scores(uint8[9] calldata ids) external pure returns (uint32[2] memory) {
        uint8[7] memory hand0 = [ids[0], ids[1], ids[4], ids[5], ids[6], ids[7], ids[8]];
        uint8[7] memory hand1 = [ids[2], ids[3], ids[4], ids[5], ids[6], ids[7], ids[8]];
        return [_evaluate7(hand0), _evaluate7(hand1)];
    }

    // ------------------------------------------------------------------ helpers

    function _requireSeated(address who) internal view {
        require(seats[0] == who || seats[1] == who, "not seated");
    }

    function _seatOf(address who) internal view returns (uint8) {
        if (seats[0] == who) return 0;
        if (seats[1] == who) return 1;
        revert("not seated");
    }

    function _toCall(uint8 seat) internal view returns (uint64) {
        uint64 alreadyIn = committed[seat];
        return currentBet > alreadyIn ? currentBet - alreadyIn : 0;
    }

    function _min64(uint64 a, uint64 b) internal pure returns (uint64) {
        return a < b ? a : b;
    }

    // ------------------------------------------------------------------ evaluator

    /// @dev Packs category + up to five ordered ranks in base 15; strictly
    ///      monotonic within and across categories.
    function _evaluate7(uint8[7] memory cards) internal pure returns (uint32 best) {
        for (uint256 mask = 0; mask < 128; mask++) {
            if (_popcount(mask) != 5) continue;
            uint8[5] memory hand;
            uint8 k = 0;
            for (uint8 i = 0; i < 7; i++) {
                if (mask & (uint256(1) << i) != 0) {
                    hand[k] = cards[i];
                    k++;
                }
            }
            uint32 s = _score5(hand);
            if (s > best) best = s;
        }
    }

    function _popcount(uint256 x) internal pure returns (uint8 c) {
        while (x != 0) {
            c += uint8(x & 1);
            x >>= 1;
        }
    }

    function _score5(uint8[5] memory hand) internal pure returns (uint32) {
        uint8[13] memory cnt;
        uint8 flushSuit = hand[0] / 13;
        bool isFlush = true;
        for (uint8 i = 0; i < 5; i++) {
            uint8 c = hand[i];
            cnt[c % 13] += 1;
            if (c / 13 != flushSuit) isFlush = false;
        }

        int8 straightHigh = -1;
        for (int8 s = 8; s >= 0; s--) {
            bool ok = true;
            for (int8 k = 0; k < 5; k++) {
                if (cnt[uint8(s + k)] == 0) {
                    ok = false;
                    break;
                }
            }
            if (ok) {
                straightHigh = s + 4;
                break;
            }
        }
        if (
            straightHigh < 0 && cnt[12] > 0 && cnt[0] > 0 && cnt[1] > 0 && cnt[2] > 0 && cnt[3] > 0
        ) {
            straightHigh = 3; // wheel: A-2-3-4-5 plays as a five-high straight
        }

        uint8 quad = 255;
        uint8 trip = 255;
        uint8 pair1 = 255;
        uint8 pair2 = 255;
        for (int8 r = 12; r >= 0; r--) {
            uint8 n = cnt[uint8(r)];
            if (n == 4) quad = uint8(r);
            else if (n == 3) trip = uint8(r);
            else if (n == 2) {
                if (pair1 == 255) pair1 = uint8(r);
                else pair2 = uint8(r);
            }
        }

        uint8[5] memory o;

        if (straightHigh >= 0 && isFlush) {
            o[0] = uint8(straightHigh);
            return _encode(8, o);
        }
        if (quad != 255) {
            o[0] = quad;
            o[1] = _highestExcluding(cnt, quad, 255);
            return _encode(7, o);
        }
        if (trip != 255 && pair1 != 255) {
            o[0] = trip;
            o[1] = pair1;
            return _encode(6, o);
        }
        if (isFlush) {
            _fillTop(cnt, o, 255, 255, 5);
            return _encode(5, o);
        }
        if (straightHigh >= 0) {
            o[0] = uint8(straightHigh);
            return _encode(4, o);
        }
        if (trip != 255) {
            o[0] = trip;
            uint8 k = 0;
            for (int8 r = 12; r >= 0 && k < 2; r--) {
                uint8 rr = uint8(r);
                if (cnt[rr] > 0 && rr != trip) {
                    o[1 + k] = rr;
                    k++;
                }
            }
            return _encode(3, o);
        }
        if (pair2 != 255) {
            o[0] = pair1;
            o[1] = pair2;
            o[2] = _highestExcluding(cnt, pair1, pair2);
            return _encode(2, o);
        }
        if (pair1 != 255) {
            o[0] = pair1;
            uint8 k = 0;
            for (int8 r = 12; r >= 0 && k < 3; r--) {
                uint8 rr = uint8(r);
                if (cnt[rr] > 0 && rr != pair1) {
                    o[1 + k] = rr;
                    k++;
                }
            }
            return _encode(1, o);
        }

        _fillTop(cnt, o, 255, 255, 5);
        return _encode(0, o);
    }

    function _highestExcluding(
        uint8[13] memory cnt,
        uint8 a,
        uint8 b
    ) internal pure returns (uint8) {
        for (int8 r = 12; r >= 0; r--) {
            uint8 rr = uint8(r);
            if (cnt[rr] > 0 && rr != a && rr != b) return rr;
        }
        return 0;
    }

    function _fillTop(uint8[13] memory cnt, uint8[5] memory o, uint8 a, uint8 b, uint8 n) internal pure {
        uint8 k = 0;
        for (int8 r = 12; r >= 0 && k < n; r--) {
            uint8 rr = uint8(r);
            if (cnt[rr] > 0 && rr != a && rr != b) {
                o[k] = rr;
                k++;
            }
        }
    }

    function _encode(uint8 category, uint8[5] memory ordered) internal pure returns (uint32 v) {
        v = category;
        for (uint8 i = 0; i < 5; i++) {
            v = v * 15 + ordered[i];
        }
    }
}
