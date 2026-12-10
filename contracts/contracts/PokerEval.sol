// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title PokerEval
/// @notice Best-five-of-seven Hold'em evaluator, shared by the lobby contract.
///         Card ids are 0..51 with rank = id % 13 (0 = deuce .. 12 = ace) and
///         suit = id / 13. Same scoring as CipherRiverTable v1.
library PokerEval {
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
