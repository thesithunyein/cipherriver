// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, ebool, Impl} from "@fhevm/solidity/lib/FHE.sol";
import {FheType} from "@fhevm/solidity/lib/FheType.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {PokerEval} from "./PokerEval.sol";

/// @title CipherRiverLobby
/// @notice Any number of two-seat confidential heads-up Hold'em tables in one
///         contract. Same rules, encrypted deal and KMS-verified showdown as
///         CipherRiverTable v1; tables are addressed by id so every player can
///         open a fresh table with one cheap transaction.
///
/// Design notes
/// - Cards live on-chain as `euint8` ciphertexts (0..51, rank = id % 13, suit = id / 13).
/// - Hole-card decryption rights go to the owning seat only (plus this contract,
///   needed for the encrypted "already dealt?" checks on later cards).
/// - Board cards become publicly decryptable as each street opens; hole cards
///   become publicly decryptable at showdown, and settlement must carry a KMS
///   signature bundle that `FHE.checkSignatures` verifies on-chain.
/// - Chips are plaintext (standard poker table state is public).
///
/// This contract is a competition demo. It is not audited. Use at your own risk.
contract CipherRiverLobby is ZamaEthereumConfig {
    // ---------------------------------------------------------------- constants

    uint64 public constant BUY_IN = 500;
    uint64 public constant SB = 5;
    uint64 public constant BB = 10;
    uint8 public constant SLOTS = 9; // 0,1 = seat0 hole | 2,3 = seat1 hole | 4..8 board
    uint8 internal constant CANDIDATES = 6;

    enum Phase {
        Waiting,
        Preflop,
        Flop,
        Turn,
        River,
        Showdown,
        Settled
    }

    struct Table {
        address[2] seats;
        uint64[2] stacks;
        uint64[2] committed; // chips this street
        uint64[2] contributed; // chips this hand
        bool[2] folded;
        bool[2] acted;
        uint8 button;
        uint8 turn;
        uint8 publicBoardCount;
        bool revealed;
        Phase phase;
        uint64 currentBet;
        uint64 minRaise;
        uint256 handNo;
        uint8[9] revealedCards;
        euint8[9] dealt;
    }

    /// @notice Everything a client needs to draw a table, in one call.
    struct TableView {
        address[2] seats;
        uint64[2] stacks;
        uint64[2] committed;
        uint64[2] contributed;
        bool[2] folded;
        uint8 button;
        uint8 turn;
        uint8 publicBoardCount;
        bool revealed;
        Phase phase;
        uint64 currentBet;
        uint64 minRaise;
        uint256 handNo;
        bytes32[9] handles;
        uint8[9] cards;
    }

    uint256 public tableCount;
    mapping(uint256 => Table) internal tables;

    // ------------------------------------------------------------------ events

    event TableOpened(uint256 indexed tableId, address indexed host);
    event SeatJoined(uint256 indexed tableId, uint8 seat, address player);
    event HandStarted(uint256 indexed tableId, uint256 handNo, uint8 button);
    event Acted(uint256 indexed tableId, uint8 seat, uint8 action, uint64 amount);
    event Street(uint256 indexed tableId, Phase phase);
    event ShowdownReady(uint256 indexed tableId);
    event ShowdownRevealed(uint256 indexed tableId, uint256[9] values, uint8 winner, uint64 pot);
    event Settled(uint256 indexed tableId, uint8 winner, uint64 pot);
    event HandVoided(uint256 indexed tableId, uint64 refund);

    // -------------------------------------------------------------------- seats

    /// @notice Opens a new table with the caller in seat 0. Returns its id.
    function openTable() external returns (uint256 tableId) {
        tableId = ++tableCount;
        Table storage t = tables[tableId];
        t.seats[0] = msg.sender;
        t.stacks[0] = BUY_IN;
        emit TableOpened(tableId, msg.sender);
        emit SeatJoined(tableId, 0, msg.sender);
    }

    function joinTable(uint256 tableId) external {
        Table storage t = _table(tableId);
        require(t.seats[1] == address(0), "table full");
        require(msg.sender != t.seats[0], "already seated");
        t.seats[1] = msg.sender;
        t.stacks[1] = BUY_IN;
        emit SeatJoined(tableId, 1, msg.sender);
    }

    // ------------------------------------------------------------------- hands

    function startHand(uint256 tableId) external {
        Table storage t = _table(tableId);
        _requireSeated(t, msg.sender);
        require(t.seats[1] != address(0), "table not full");
        require(t.phase == Phase.Waiting || t.phase == Phase.Settled, "hand in progress");

        t.handNo += 1;
        t.button = t.handNo % 2 == 1 ? 0 : 1;

        // Demo-table rebuy so the game always continues.
        if (t.stacks[0] < BB) t.stacks[0] = BUY_IN;
        if (t.stacks[1] < BB) t.stacks[1] = BUY_IN;

        t.folded[0] = false;
        t.folded[1] = false;
        t.committed[0] = 0;
        t.committed[1] = 0;
        t.contributed[0] = 0;
        t.contributed[1] = 0;
        t.acted[0] = false;
        t.acted[1] = false;
        t.revealed = false;
        delete t.revealedCards;
        delete t.dealt;
        t.publicBoardCount = 0;

        _drawCard(t, 0);
        _drawCard(t, 1);
        _drawCard(t, 2);
        _drawCard(t, 3);
        FHE.allow(t.dealt[0], t.seats[0]);
        FHE.allow(t.dealt[1], t.seats[0]);
        FHE.allow(t.dealt[2], t.seats[1]);
        FHE.allow(t.dealt[3], t.seats[1]);

        uint8 sbSeat = t.button;
        uint8 bbSeat = 1 - t.button;

        uint64 sbPost = _min64(SB, t.stacks[sbSeat]);
        t.stacks[sbSeat] -= sbPost;
        t.committed[sbSeat] = sbPost;
        t.contributed[sbSeat] = sbPost;

        uint64 bbPost = _min64(BB, t.stacks[bbSeat]);
        t.stacks[bbSeat] -= bbPost;
        t.committed[bbSeat] = bbPost;
        t.contributed[bbSeat] = bbPost;

        t.currentBet = t.committed[bbSeat];
        if (t.committed[sbSeat] > t.currentBet) t.currentBet = t.committed[sbSeat];
        t.minRaise = BB;
        t.turn = t.button; // small blind acts first preflop
        t.phase = Phase.Preflop;

        emit HandStarted(tableId, t.handNo, t.button);
        emit Street(tableId, Phase.Preflop);
    }

    /// @param action 0 = fold, 1 = check/call, 2 = raise (to `amount`), 3 = all-in
    function act(uint256 tableId, uint8 action, uint64 amount) external {
        Table storage t = _table(tableId);
        _requireSeated(t, msg.sender);
        require(
            t.phase == Phase.Preflop || t.phase == Phase.Flop || t.phase == Phase.Turn || t.phase == Phase.River,
            "no betting"
        );
        uint8 seat = _seatOf(t, msg.sender);
        require(seat == t.turn, "not your turn");

        uint64 toCall = _toCall(t, seat);

        if (action == 0) {
            t.folded[seat] = true;
            t.acted[seat] = true;
            emit Acted(tableId, seat, 0, 0);
            _settleFold(tableId, t, 1 - seat);
            return;
        }

        if (action == 1) {
            uint64 callPay = _min64(toCall, t.stacks[seat]);
            _commit(t, seat, callPay);
            t.acted[seat] = true;
            emit Acted(tableId, seat, 1, callPay);
            _proceed(tableId, t, seat);
            return;
        }

        uint64 maxTo = t.committed[seat] + t.stacks[seat];
        uint64 minTo = t.currentBet + t.minRaise;
        if (minTo > maxTo) minTo = maxTo;
        uint64 target = action == 3 ? maxTo : amount;
        if (target < minTo) target = minTo;
        if (target > maxTo) target = maxTo;

        if (target <= t.currentBet) {
            // Not a legal raise for this stack; treat as a call.
            uint64 callPay = _min64(toCall, t.stacks[seat]);
            _commit(t, seat, callPay);
            t.acted[seat] = true;
            emit Acted(tableId, seat, 1, callPay);
            _proceed(tableId, t, seat);
            return;
        }

        uint64 pay = target - t.committed[seat];
        _commit(t, seat, pay);
        t.acted[seat] = true;
        t.minRaise = target - t.currentBet;
        t.currentBet = target;
        t.acted[1 - seat] = false;
        emit Acted(tableId, seat, action, target);
        _proceed(tableId, t, seat);
    }

    /// @notice Verifies the KMS-signed reveal and settles the hand on plaintext.
    ///         Anyone may submit it: the proof, not the sender, is what is trusted.
    /// @dev `values[i]` are the decrypted card ids for slots 0..8.
    function showdown(uint256 tableId, uint256[9] calldata values, bytes calldata decryptionProof) external {
        Table storage t = _table(tableId);
        require(t.phase == Phase.Showdown, "not showdown");
        require(!t.revealed, "revealed");

        bytes32[] memory handles = new bytes32[](SLOTS);
        for (uint8 i = 0; i < SLOTS; i++) {
            handles[i] = euint8.unwrap(t.dealt[i]);
        }
        FHE.checkSignatures(handles, abi.encode(values), decryptionProof);

        bool[52] memory seen;
        for (uint8 i = 0; i < SLOTS; i++) {
            require(values[i] < 52, "bad card");
            require(!seen[values[i]], "duplicate card");
            seen[values[i]] = true;
            t.revealedCards[i] = uint8(values[i]);
        }
        t.revealed = true;

        uint32[2] memory s = _scoresOf(t.revealedCards);
        uint8 winner = s[0] > s[1] ? 0 : s[1] > s[0] ? 1 : 2;

        uint64 pot = _payout(t, winner);
        t.phase = Phase.Settled;

        emit ShowdownRevealed(tableId, values, winner, pot);
        emit Settled(tableId, winner, pot);
    }

    /// @notice Escape hatch: refunds the hand if the encrypted deal produced a
    ///         duplicate card or anything else blocks settlement.
    function voidHand(uint256 tableId) external {
        Table storage t = _table(tableId);
        _requireSeated(t, msg.sender);
        require(t.phase != Phase.Waiting && t.phase != Phase.Settled, "no active hand");
        uint64 refund = t.contributed[0] + t.contributed[1];
        t.stacks[0] += t.contributed[0];
        t.stacks[1] += t.contributed[1];
        t.contributed[0] = 0;
        t.contributed[1] = 0;
        t.committed[0] = 0;
        t.committed[1] = 0;
        t.currentBet = 0;
        t.phase = Phase.Settled;
        emit HandVoided(tableId, refund);
    }

    // -------------------------------------------------------------- encrypted deal

    /// @dev Same deal as v1: six encrypted candidates from `randEuint8(64)` per
    ///      slot, keep the first that is below 52 and not already dealt (one
    ///      `fheIsIn` host call each). Dealing is split by street so every
    ///      transaction stays inside gas and HCU limits.
    function _drawCard(Table storage t, uint8 slot) internal {
        euint8[CANDIDATES] memory cands;
        ebool[CANDIDATES] memory ok;
        for (uint8 j = 0; j < CANDIDATES; j++) {
            cands[j] = FHE.randEuint8(64);
            ok[j] = FHE.and(FHE.lt(cands[j], 52), FHE.not(_isIn(t, cands[j], slot)));
        }

        euint8 chosen = cands[0];
        ebool satisfied = ok[0];
        for (uint8 j = 1; j < CANDIDATES; j++) {
            chosen = FHE.select(satisfied, chosen, cands[j]);
            satisfied = FHE.or(satisfied, ok[j]);
        }

        euint8 foldedCard = FHE.select(FHE.lt(cands[0], 52), cands[0], FHE.sub(cands[0], 52));
        chosen = FHE.select(satisfied, chosen, foldedCard);

        t.dealt[slot] = chosen;
        FHE.allowThis(chosen);
    }

    function _isIn(Table storage t, euint8 card, uint8 upTo) internal returns (ebool) {
        if (upTo == 0) return FHE.asEbool(false);
        bytes32[] memory pool = new bytes32[](upTo);
        for (uint8 i = 0; i < upTo; i++) {
            pool[i] = euint8.unwrap(t.dealt[i]);
        }
        return ebool.wrap(Impl.isIn(euint8.unwrap(card), pool, FheType.Uint8));
    }

    // -------------------------------------------------------------- betting flow

    function _commit(Table storage t, uint8 seat, uint64 amount) internal {
        t.stacks[seat] -= amount;
        t.committed[seat] += amount;
        t.contributed[seat] += amount;
    }

    function _proceed(uint256 tableId, Table storage t, uint8 actor) internal {
        bool bothActed = t.acted[0] && t.acted[1];
        bool equal = t.committed[0] == t.committed[1];
        bool allIn = t.stacks[0] == 0 || t.stacks[1] == 0;
        if (bothActed && (equal || allIn)) {
            _advance(tableId, t);
            return;
        }
        t.turn = 1 - actor;
    }

    function _advance(uint256 tableId, Table storage t) internal {
        t.committed[0] = 0;
        t.committed[1] = 0;
        t.acted[0] = false;
        t.acted[1] = false;
        t.currentBet = 0;
        t.minRaise = BB;

        bool allIn = t.stacks[0] == 0 || t.stacks[1] == 0;
        if (t.phase == Phase.River || allIn) {
            _openShowdown(tableId, t);
            return;
        }

        if (t.phase == Phase.Preflop) {
            _drawCard(t, 4);
            _drawCard(t, 5);
            _drawCard(t, 6);
            FHE.makePubliclyDecryptable(t.dealt[4]);
            FHE.makePubliclyDecryptable(t.dealt[5]);
            FHE.makePubliclyDecryptable(t.dealt[6]);
            t.publicBoardCount = 3;
            t.phase = Phase.Flop;
        } else if (t.phase == Phase.Flop) {
            _drawCard(t, 7);
            FHE.makePubliclyDecryptable(t.dealt[7]);
            t.publicBoardCount = 4;
            t.phase = Phase.Turn;
        } else {
            _drawCard(t, 8);
            FHE.makePubliclyDecryptable(t.dealt[8]);
            t.publicBoardCount = 5;
            t.phase = Phase.River;
        }
        t.turn = 1 - t.button;
        emit Street(tableId, t.phase);
    }

    function _openShowdown(uint256 tableId, Table storage t) internal {
        // Deal and expose any board cards skipped by an early all-in.
        for (uint8 i = t.publicBoardCount + 4; i < SLOTS; i++) {
            _drawCard(t, i);
            FHE.makePubliclyDecryptable(t.dealt[i]);
        }
        t.publicBoardCount = 5;
        FHE.makePubliclyDecryptable(t.dealt[0]);
        FHE.makePubliclyDecryptable(t.dealt[1]);
        FHE.makePubliclyDecryptable(t.dealt[2]);
        FHE.makePubliclyDecryptable(t.dealt[3]);
        t.phase = Phase.Showdown;
        emit ShowdownReady(tableId);
    }

    function _settleFold(uint256 tableId, Table storage t, uint8 winner) internal {
        uint64 pot = _payout(t, winner);
        t.phase = Phase.Settled;
        emit Settled(tableId, winner, pot);
    }

    /// @dev Returns the pot paid to `winner` (2 = split). Refunds any uncalled
    ///      chips to the player who put them in before awarding the matched pot.
    function _payout(Table storage t, uint8 winner) internal returns (uint64 pot) {
        uint64 c0 = t.contributed[0];
        uint64 c1 = t.contributed[1];
        uint64 matched = _min64(c0, c1);
        if (c0 > matched) t.stacks[0] += c0 - matched;
        if (c1 > matched) t.stacks[1] += c1 - matched;

        pot = matched * 2;
        if (winner == 2) {
            t.stacks[0] += matched;
            t.stacks[1] += matched;
        } else {
            t.stacks[winner] += pot;
        }

        t.contributed[0] = 0;
        t.contributed[1] = 0;
        t.committed[0] = 0;
        t.committed[1] = 0;
    }

    // -------------------------------------------------------------------- views

    function tableState(uint256 tableId) external view returns (TableView memory v) {
        Table storage t = tables[tableId];
        v.seats = t.seats;
        v.stacks = t.stacks;
        v.committed = t.committed;
        v.contributed = t.contributed;
        v.folded = t.folded;
        v.button = t.button;
        v.turn = t.turn;
        v.publicBoardCount = t.publicBoardCount;
        v.revealed = t.revealed;
        v.phase = t.phase;
        v.currentBet = t.currentBet;
        v.minRaise = t.minRaise;
        v.handNo = t.handNo;
        for (uint8 i = 0; i < SLOTS; i++) {
            v.handles[i] = euint8.unwrap(t.dealt[i]);
        }
        v.cards = t.revealedCards;
    }

    /// @notice Encrypted card handles, slot order: 0,1 = seat0 hole; 2,3 = seat1
    ///         hole; 4..8 = board. Ciphertexts only; decryption goes through ACL.
    function cardHandles(uint256 tableId) external view returns (bytes32[9] memory out) {
        Table storage t = tables[tableId];
        for (uint8 i = 0; i < SLOTS; i++) {
            out[i] = euint8.unwrap(t.dealt[i]);
        }
    }

    /// @notice Plaintext cards after a verified showdown (zeros before that).
    function publicCards(uint256 tableId) external view returns (uint8[9] memory) {
        return tables[tableId].revealedCards;
    }

    /// @notice Pure helper so anyone can re-check a showdown result.
    function scores(uint8[9] calldata ids) external pure returns (uint32[2] memory) {
        uint8[9] memory m = ids;
        return _scoresOf(m);
    }

    // ------------------------------------------------------------------ helpers

    function _scoresOf(uint8[9] memory c) internal pure returns (uint32[2] memory) {
        uint8[7] memory hand0 = [c[0], c[1], c[4], c[5], c[6], c[7], c[8]];
        uint8[7] memory hand1 = [c[2], c[3], c[4], c[5], c[6], c[7], c[8]];
        return [PokerEval._evaluate7(hand0), PokerEval._evaluate7(hand1)];
    }

    function _table(uint256 tableId) internal view returns (Table storage t) {
        t = tables[tableId];
        require(t.seats[0] != address(0), "no table");
    }

    function _requireSeated(Table storage t, address who) internal view {
        require(t.seats[0] == who || t.seats[1] == who, "not seated");
    }

    function _seatOf(Table storage t, address who) internal view returns (uint8) {
        if (t.seats[0] == who) return 0;
        if (t.seats[1] == who) return 1;
        revert("not seated");
    }

    function _toCall(Table storage t, uint8 seat) internal view returns (uint64) {
        uint64 alreadyIn = t.committed[seat];
        return t.currentBet > alreadyIn ? t.currentBet - alreadyIn : 0;
    }

    function _min64(uint64 a, uint64 b) internal pure returns (uint64) {
        return a < b ? a : b;
    }
}
