// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint8, externalEbool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title Copycat: a 4-player social deduction game on Zama FHEVM
/// @notice One of four villagers is the Copycat. Nobody (players, the game server, the deployer) can read
///         who it is, the faces' secret traits, challenge answers or ballots: they are FHE ciphertexts.
///
/// Privacy model
///  - Avatars (0..3) are the public figures on the map. Which seat (wallet) controls which avatar is an
///    encrypted permutation `av[seat]`, drawn at the deal and reshuffled after every copy, so a wallet can
///    never be tied to an avatar by anyone except its owner and the game server, which routes moves. The
///    server can't read faces, roles or traits. It does see which wallet a public station result belongs to.
///    A player colluding with the server could combine faces with the mapping and find the copier.
///  - Every seat sends exactly one encrypted bundle per round (`submitRound`), whatever its role. Copy and
///    station actions ride in it, so that transaction doesn't reveal what its sender did. A challenge is its
///    own transaction (`challenge`) so the verdict comes at once: the chain sees that someone challenged,
///    not whom or which trait.
///  - Public results are per avatar (station HIT/MISS) or per face (which face was copied, which face glitched).
///  - Votes target avatars; tallies are published only after every ballot is in.
///  - At the end, roles and the seat/avatar mapping are publicly decrypted and verified with KMS proofs.
///
/// Rules (mirror frontend/src/game/match.ts)
///  - 6 rounds; meetings after rounds 3 and 6. Copycat voted out = Crew win; innocent voted out or
///    Copycat still free after round 6 = Copycat wins. Ties / fewer than 2 votes = nobody out.
///  - Copy: Copycat only. Takes the target avatar's face and learns ONE random trait of it.
///  - Challenge: once (a station HIT gives it back). Asks the target avatar for one trait; only the
///    challenger learns MATCH / MISMATCH, right away (`challenge`). Crew always answer truthfully; the
///    Copycat answers with the trait it knows, or else the bluff from its last bundle (a random one before).
///  - Stations: archery / cauldron / bell test trait slot 0 / 1 / 2 of the face you wear. HIT = right answer
///    and good timing. Shown publicly over the avatar. One station per round, and never the one you used
///    last; a copy wipes that memory with the rest of the evidence (or it would give look-alikes away).
///  - Glitch: end of every round, 50% chance the Copycat's face flickers on every avatar wearing it (public).
contract CopycatGame is ZamaEthereumConfig {
    // ------------------------------------------------------------------ constants
    uint8 public constant SEATS = 4;
    uint8 public constant SLOTS = 3;
    uint8 public constant ROUNDS = 6;
    /// value of a trait you don't know (traits are 0..7)
    uint8 public constant UNKNOWN = 8;
    /// "no target" / "nobody" (avatars are 0..3)
    uint8 public constant NONE = 255;
    /// station result codes, per avatar per station
    uint8 public constant ST_UNUSED = 0;
    uint8 public constant ST_MISS = 1;
    uint8 public constant ST_HIT = 2;

    uint32 public constant MIN_ROUND_SECONDS = 20;
    uint32 public constant MAX_ROUND_SECONDS = 600;
    /// after a deadline plus this grace, anyone can cancel a stalled game and refund every stake
    uint64 public constant STALL_GRACE = 1 hours;

    /// steps of `endRound`: 0 = prepare, 1..4 = resolve seat 0..3, 5 = copy / shuffle / glitch
    uint8 internal constant STEP_FINISH = 5;

    enum Phase {
        None,
        Lobby,
        Playing,
        Voting,
        Tallying,
        Revealing,
        Done
    }

    enum Winner {
        None,
        Crew,
        Copycat,
        Cancelled
    }

    // ------------------------------------------------------------------ storage
    struct Room {
        address host;
        address[4] players;
        uint8 seats;
        Phase phase;
        uint8 round; // 1..6
        uint8 step; // progress of endRound (0 = not started)
        uint32 roundSeconds;
        uint64 stake; // per player, in stakeToken units (0 = free room)
        uint64 deadline; // unix seconds; end of the current round / vote
        bool[4] acted; // submitted this round's bundle
        bool[4] voted;
        uint8 eliminated; // avatar sent away by the last vote (NONE = nobody)
        Winner winner;
        uint8 copycatSeat; // filled at settlement
    }

    /// everything encrypted about a room
    struct Hidden {
        // the deal
        ebool[4] isCopycat; // by seat; readable by that seat only
        euint8[4] av; // by seat: which avatar this seat controls; seat + server
        euint8[4] look; // by seat: which face (0..3) this seat wears; seat only
        euint8[3][4] traits; // by face, slot: the faces' secret traits 0..7; nobody
        euint8[3][4] known; // by seat, slot: what this seat knows about its current face; seat only
        ebool[4] canChallenge; // by seat; seat only
        euint8[4] lastStation; // by seat: the station it used last (0..2), or NONE; nobody
        euint8[4] lookOfAvatar; // by avatar: which face it shows; all 4 players (to draw the map)
        // this round's bundles (by seat)
        euint8[4] copyTarget;
        euint8[4] challengeTarget;
        euint8[4] challengeSlot;
        euint8[3][4] bluff;
        euint8[3][4] station;
        ebool[3][4] timed;
        // round resolution
        euint8[3][4] faceTrait; // by seat, slot: trait of the face the seat wears (prepared in step 0)
        ebool[3][4] honest; // by seat, slot: would this seat's answer match? (Crew: always)
        ebool[4] challenged; // by seat: did its challenge go through this round; seat only
        ebool[4] challengeResult; // by seat: MATCH (true) / MISMATCH; seat only
        euint8[3][4] stationByAvatar; // by avatar, station: ST_* code; public after the round
        euint8 copiedFace; // NONE or the face that was copied this round; public
        euint8 glitchFace; // NONE or the face that flickered; public
        // votes
        euint8[4] tally; // by avatar
        // stakes
        euint64[4] deposit; // by seat: what the token actually moved in
        ebool[4] paid; // by seat: deposit == stake; public
    }

    IERC7984 public immutable stakeToken;
    /// routes movement, so it may read which avatar a seat moves. Fixed at deployment: a host who could
    /// name it would name itself and follow every wallet through the reshuffles. It can never take a seat.
    address public immutable gameServer;
    uint256 public nextRoomId = 1;
    mapping(uint256 => Room) internal _rooms;
    mapping(uint256 => Hidden) internal _hidden;

    // ------------------------------------------------------------------ events
    event RoomCreated(uint256 indexed roomId, address indexed host, uint64 stake, uint32 roundSeconds);
    event PlayerJoined(uint256 indexed roomId, address indexed player, uint8 seat);
    event PlayerLeft(uint256 indexed roomId, address indexed player);
    event GameStarted(uint256 indexed roomId, uint64 deadline);
    event RoundSubmitted(uint256 indexed roomId, uint8 round, uint8 seat);
    /// an instant challenge: `valid` and `result` (MATCH) are readable by the challenger only
    event Challenged(uint256 indexed roomId, uint8 round, uint8 seat, bytes32 valid, bytes32 result);
    event RoundStep(uint256 indexed roomId, uint8 round, uint8 step);
    /// handles to publicly decrypt: the copied face, the glitching face, and station results by avatar
    event RoundEnded(uint256 indexed roomId, uint8 round, bytes32 copiedFace, bytes32 glitchFace, bytes32[12] stations);
    event RoundStarted(uint256 indexed roomId, uint8 round, uint64 deadline);
    event VotingStarted(uint256 indexed roomId, uint8 round, uint64 deadline);
    event VoteCast(uint256 indexed roomId, uint8 seat);
    event TallyReady(uint256 indexed roomId, bytes32[4] tally);
    event VoteResolved(uint256 indexed roomId, uint8 round, uint8 eliminatedAvatar);
    event RevealReady(uint256 indexed roomId, bytes32[8] handles);
    event GameOver(uint256 indexed roomId, Winner winner, uint8 copycatSeat, uint8 eliminatedAvatar);

    // ------------------------------------------------------------------ errors
    error BadRoom();
    error WrongPhase(Phase expected, Phase actual);
    error NotSeated();
    error AlreadySeated();
    error RoomFull();
    error NotHost();
    error BadSettings();
    error AlreadyActed();
    error RoundNotOver();
    error Resolving();
    error StakeNotPaid(uint8 seat);
    error BadSeat();
    error NotStalled();
    error ServerCannotPlay();

    constructor(IERC7984 token, address server) {
        stakeToken = token;
        gameServer = server;
    }

    // ================================================================== lobby
    /// @notice create a room and take seat 0
    /// @param stake per-player stake in `stakeToken` units (0 = free room). Needs `setOperator(game)` first.
    /// @param roundSeconds length of a round and of a vote
    function createRoom(uint64 stake, uint32 roundSeconds) external returns (uint256 roomId) {
        if (roundSeconds < MIN_ROUND_SECONDS || roundSeconds > MAX_ROUND_SECONDS) revert BadSettings();
        roomId = nextRoomId++;
        Room storage r = _rooms[roomId];
        r.host = msg.sender;
        r.phase = Phase.Lobby;
        r.stake = stake;
        r.roundSeconds = roundSeconds;
        r.eliminated = NONE;
        emit RoomCreated(roomId, msg.sender, stake, roundSeconds);
        _seat(roomId, r);
    }

    function joinRoom(uint256 roomId) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Lobby);
        if (r.seats >= SEATS) revert RoomFull();
        if (_seatOf(r, msg.sender) != NONE) revert AlreadySeated();
        _seat(roomId, r);
    }

    /// @notice leave a lobby; your stake is refunded
    function leaveRoom(uint256 roomId) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Lobby);
        uint8 s = _seatOf(r, msg.sender);
        if (s == NONE) revert NotSeated();
        _unseat(roomId, r, s);
    }

    /// @notice the host removes a player from the lobby (e.g. one whose stake didn't go through); refunded
    function kick(uint256 roomId, uint8 seat) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Lobby);
        if (msg.sender != r.host) revert NotHost();
        if (seat >= r.seats || seat == 0) revert BadSeat();
        _unseat(roomId, r, seat);
    }

    function _seat(uint256 roomId, Room storage r) internal {
        if (msg.sender == gameServer) revert ServerCannotPlay();
        uint8 s = r.seats++;
        r.players[s] = msg.sender;
        if (r.stake > 0) {
            Hidden storage h = _hidden[roomId];
            euint64 amount = FHE.asEuint64(r.stake);
            FHE.allowTransient(amount, address(stakeToken));
            // ERC-7984 doesn't revert on a short balance, it moves 0: keep what actually moved
            euint64 moved = stakeToken.confidentialTransferFrom(msg.sender, address(this), amount);
            FHE.allowThis(moved);
            h.deposit[s] = moved;
            ebool ok = FHE.eq(moved, r.stake);
            FHE.allowThis(ok);
            FHE.makePubliclyDecryptable(ok);
            h.paid[s] = ok;
        }
        emit PlayerJoined(roomId, msg.sender, s);
    }

    function _unseat(uint256 roomId, Room storage r, uint8 s) internal {
        address who = r.players[s];
        Hidden storage h = _hidden[roomId];
        if (r.stake > 0) _pay(who, h.deposit[s]);
        // keep seats packed
        uint8 last = r.seats - 1;
        if (s != last) {
            r.players[s] = r.players[last];
            h.deposit[s] = h.deposit[last];
            h.paid[s] = h.paid[last];
        }
        r.players[last] = address(0);
        h.deposit[last] = euint64.wrap(0);
        h.paid[last] = ebool.wrap(0);
        r.seats = last;
        emit PlayerLeft(roomId, who);
        if (last == 0) {
            r.phase = Phase.Done;
            r.winner = Winner.Cancelled;
        } else if (who == r.host) {
            r.host = r.players[0];
        }
    }

    // ================================================================== the deal
    /// @notice start once all four seats are filled. With stakes, pass the public decryption of the four
    ///         `paid` flags (handles from `paidHandles`) and its KMS proof.
    function startGame(uint256 roomId, bytes calldata paidCleartexts, bytes calldata decryptionProof) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Lobby);
        if (r.seats != SEATS) revert BadSettings();
        if (_seatOf(r, msg.sender) == NONE) revert NotSeated();
        Hidden storage h = _hidden[roomId];

        if (r.stake > 0) {
            bytes32[] memory handles = new bytes32[](4);
            for (uint8 s = 0; s < SEATS; s++) handles[s] = FHE.toBytes32(h.paid[s]);
            FHE.checkSignatures(handles, paidCleartexts, decryptionProof);
            (bool p0, bool p1, bool p2, bool p3) = abi.decode(paidCleartexts, (bool, bool, bool, bool));
            if (!p0) revert StakeNotPaid(0);
            if (!p1) revert StakeNotPaid(1);
            if (!p2) revert StakeNotPaid(2);
            if (!p3) revert StakeNotPaid(3);
        }

        // the Copycat: one random seat, never decrypted for anyone but itself
        euint8 copycat = FHE.randEuint8(4);
        // seats get a random avatar each, and avatars get a random face each: the server knows the first
        // permutation, so the second must be drawn separately or it would know everyone's face
        euint8[4] memory av = _shuffle([FHE.asEuint8(0), FHE.asEuint8(1), FHE.asEuint8(2), FHE.asEuint8(3)]);

        for (uint8 f = 0; f < SEATS; f++) {
            for (uint8 k = 0; k < SLOTS; k++) {
                euint8 t = FHE.randEuint8(8);
                FHE.allowThis(t);
                h.traits[f][k] = t;
            }
        }
        euint8[4] memory faces = _shuffle([FHE.asEuint8(0), FHE.asEuint8(1), FHE.asEuint8(2), FHE.asEuint8(3)]);
        for (uint8 a = 0; a < SEATS; a++) _setLookOfAvatar(r, h, a, faces[a]);

        euint8 unknown = FHE.asEuint8(UNKNOWN);
        ebool yes = FHE.asEbool(true);
        for (uint8 s = 0; s < SEATS; s++) {
            address p = r.players[s];
            ebool cc = FHE.eq(copycat, s);
            FHE.allowThis(cc);
            FHE.allow(cc, p);
            h.isCopycat[s] = cc;

            _setAv(r, h, s, av[s]);
            euint8 faceOf = faces[0];
            for (uint8 a = 1; a < SEATS; a++) faceOf = FHE.select(FHE.eq(av[s], a), faces[a], faceOf);
            _setLook(h, s, p, faceOf);

            // Crew know the face they wear; the Copycat wears a stolen face and knows none of it
            for (uint8 k = 0; k < SLOTS; k++) {
                euint8 v = FHE.select(cc, unknown, _traitOfFace(h, faceOf, k));
                FHE.allowThis(v);
                FHE.allow(v, p);
                h.known[s][k] = v;
            }

            // the Copycat's answers before its first bundle: random guesses (Crew answers are never used)
            for (uint8 k = 0; k < SLOTS; k++) h.bluff[s][k] = _keep(FHE.randEuint8(8));

            FHE.allowThis(yes);
            FHE.allow(yes, p);
            h.canChallenge[s] = yes;
            h.lastStation[s] = _keep(FHE.asEuint8(NONE));
        }

        r.phase = Phase.Playing;
        r.round = 1;
        r.deadline = uint64(block.timestamp) + r.roundSeconds;
        emit GameStarted(roomId, r.deadline);
        emit RoundStarted(roomId, 1, r.deadline);
    }

    // ================================================================== a round
    /// @notice one encrypted bundle per seat per round. Everyone sends one, so nobody can tell who did what.
    ///  copyTarget      avatar to copy, or NONE (ignored unless you are the Copycat)
    ///  challengeTarget avatar to challenge, or NONE; challengeSlot 0..2
    ///  bluff           your answers if someone challenges you (ignored for Crew: they always tell the truth)
    ///  station         your answer at archery / cauldron / bell (0..7), or UNKNOWN (8) if you didn't go
    ///  timed           whether you stopped each station's timing bar in the gold zone
    struct RoundInput {
        externalEuint8 copyTarget;
        externalEuint8 challengeTarget;
        externalEuint8 challengeSlot;
        externalEuint8[3] bluff;
        externalEuint8[3] station;
        externalEbool[3] timed;
    }

    function submitRound(uint256 roomId, RoundInput calldata input, bytes calldata inputProof) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Playing);
        if (r.step != 0) revert Resolving();
        uint8 s = _seatOf(r, msg.sender);
        if (s == NONE) revert NotSeated();
        if (r.acted[s]) revert AlreadyActed();
        Hidden storage h = _hidden[roomId];

        h.copyTarget[s] = _keep(FHE.fromExternal(input.copyTarget, inputProof));
        h.challengeTarget[s] = _keep(FHE.fromExternal(input.challengeTarget, inputProof));
        h.challengeSlot[s] = _keep(FHE.fromExternal(input.challengeSlot, inputProof));
        for (uint8 k = 0; k < SLOTS; k++) {
            h.bluff[s][k] = _keep(FHE.fromExternal(input.bluff[k], inputProof));
            h.station[s][k] = _keep(FHE.fromExternal(input.station[k], inputProof));
            ebool t = FHE.fromExternal(input.timed[k], inputProof);
            FHE.allowThis(t);
            h.timed[s][k] = t;
        }
        r.acted[s] = true;
        emit RoundSubmitted(roomId, r.round, s);
    }

    /// @notice challenge an avatar now and learn MATCH / MISMATCH straight away (decrypt `result` from the
    ///         Challenged event; only you can). The target and the slot are encrypted: the chain shows that
    ///         you challenged, not whom or what. Uses your challenge (a station HIT gives it back).
    function challenge(uint256 roomId, externalEuint8 targetIn, externalEuint8 slotIn, bytes calldata inputProof) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Playing);
        if (r.step != 0) revert Resolving();
        uint8 s = _seatOf(r, msg.sender);
        if (s == NONE) revert NotSeated();
        Hidden storage h = _hidden[roomId];
        address p = r.players[s];
        euint8 target = FHE.fromExternal(targetIn, inputProof);
        euint8 slot = FHE.fromExternal(slotIn, inputProof);

        ebool valid = FHE.and(h.canChallenge[s], FHE.and(FHE.lt(target, SEATS), FHE.ne(target, h.av[s])));
        ebool[3] memory slotIs;
        for (uint8 k = 0; k < SLOTS; k++) slotIs[k] = FHE.eq(slot, k);

        // the seat behind the target avatar: the face it wears, its role, what it knows and its bluff for that slot
        euint8 unknown = FHE.asEuint8(UNKNOWN);
        euint8 tLook = FHE.asEuint8(0);
        ebool tCopycat = FHE.asEbool(false);
        euint8 tKnown = unknown;
        euint8 tBluff = unknown;
        for (uint8 q = 0; q < SEATS; q++) {
            ebool isT = FHE.eq(h.av[q], target);
            euint8 kq = h.known[q][0];
            euint8 bq = h.bluff[q][0];
            for (uint8 k = 1; k < SLOTS; k++) {
                kq = FHE.select(slotIs[k], h.known[q][k], kq);
                bq = FHE.select(slotIs[k], h.bluff[q][k], bq);
            }
            tLook = FHE.select(isT, h.look[q], tLook);
            tCopycat = FHE.or(tCopycat, FHE.and(isT, h.isCopycat[q]));
            tKnown = FHE.select(isT, kq, tKnown);
            tBluff = FHE.select(isT, bq, tBluff);
        }
        // the face's real trait for that slot
        euint8 trait = _traitOfFace(h, tLook, 0);
        for (uint8 k = 1; k < SLOTS; k++) trait = FHE.select(slotIs[k], _traitOfFace(h, tLook, k), trait);
        // Crew tell the truth; the Copycat says what it knows, or bluffs
        euint8 answer = FHE.select(FHE.lt(tKnown, UNKNOWN), tKnown, tBluff);
        ebool result = FHE.and(valid, FHE.or(FHE.not(tCopycat), FHE.eq(answer, trait)));

        // the challenge is spent (a HIT at a station gives it back when the round resolves)
        ebool can = FHE.and(h.canChallenge[s], FHE.not(valid));
        FHE.allowThis(can);
        FHE.allow(can, p);
        h.canChallenge[s] = can;
        FHE.allowThis(valid);
        FHE.allow(valid, p);
        FHE.allowThis(result);
        FHE.allow(result, p);
        emit Challenged(roomId, r.round, s, FHE.toBytes32(valid), FHE.toBytes32(result));
    }

    /// @notice resolve the round, one step per call (keeps each transaction under the FHE compute limit).
    ///         Anyone may call once every seat has submitted or the round's time is up. Call until RoundEnded.
    function endRound(uint256 roomId) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Playing);
        if (r.step == 0 && !(_allActed(r) || block.timestamp >= r.deadline)) revert RoundNotOver();
        Hidden storage h = _hidden[roomId];

        uint8 step = r.step;
        if (step == 0) {
            _fillMissing(r, h);
            _prepare(h);
        } else if (step <= SEATS) {
            _resolveSeat(r, h, step - 1);
        } else {
            _finishRound(roomId, r, h);
            return;
        }
        r.step = step + 1;
        emit RoundStep(roomId, r.round, step);
    }

    /// seats that didn't submit in time do nothing this round
    function _fillMissing(Room storage r, Hidden storage h) internal {
        euint8 none = FHE.asEuint8(NONE);
        euint8 unknown = FHE.asEuint8(UNKNOWN);
        ebool no = FHE.asEbool(false);
        bool any;
        for (uint8 s = 0; s < SEATS; s++) {
            if (r.acted[s]) continue;
            any = true;
            h.copyTarget[s] = none;
            h.challengeTarget[s] = none;
            h.challengeSlot[s] = unknown;
            for (uint8 k = 0; k < SLOTS; k++) {
                h.bluff[s][k] = unknown;
                h.station[s][k] = unknown;
                h.timed[s][k] = no;
            }
        }
        if (any) {
            FHE.allowThis(none);
            FHE.allowThis(unknown);
            FHE.allowThis(no);
        }
    }

    /// step 0: the trait of the face each seat wears, and whether its answer to a challenge would match
    function _prepare(Hidden storage h) internal {
        for (uint8 s = 0; s < SEATS; s++) {
            ebool crew = FHE.not(h.isCopycat[s]);
            for (uint8 k = 0; k < SLOTS; k++) {
                euint8 t = _traitOfFace(h, h.look[s], k);
                FHE.allowThis(t);
                h.faceTrait[s][k] = t;
                ebool hon = FHE.or(crew, FHE.eq(h.bluff[s][k], t));
                FHE.allowThis(hon);
                h.honest[s][k] = hon;
            }
        }
        // station results are rebuilt every round
        euint8 zero = FHE.asEuint8(ST_UNUSED);
        FHE.allowThis(zero);
        for (uint8 a = 0; a < SEATS; a++) {
            for (uint8 k = 0; k < SLOTS; k++) h.stationByAvatar[a][k] = zero;
        }
    }

    /// steps 1..4: seat s's challenge and station visits
    function _resolveSeat(Room storage r, Hidden storage h, uint8 s) internal {
        address p = r.players[s];

        // --- challenge: valid if the seat still has one and named a target
        euint8 target = h.challengeTarget[s];
        ebool valid = FHE.and(h.canChallenge[s], FHE.lt(target, SEATS));
        ebool[3] memory slotIs;
        for (uint8 k = 0; k < SLOTS; k++) slotIs[k] = FHE.eq(h.challengeSlot[s], k);
        ebool result = FHE.asEbool(false);
        for (uint8 q = 0; q < SEATS; q++) {
            // the target seat answers truthfully (Crew) or with its bluff (Copycat)
            ebool answer = FHE.and(slotIs[0], h.honest[q][0]);
            answer = FHE.or(answer, FHE.and(slotIs[1], h.honest[q][1]));
            answer = FHE.or(answer, FHE.and(slotIs[2], h.honest[q][2]));
            result = FHE.or(result, FHE.and(FHE.eq(h.av[q], target), answer));
        }
        result = FHE.and(valid, result);
        FHE.allowThis(valid);
        FHE.allow(valid, p);
        h.challenged[s] = valid;
        FHE.allowThis(result);
        FHE.allow(result, p);
        h.challengeResult[s] = result;

        // --- stations: HIT = right answer for the face you wear AND good timing. Only the first allowed
        // station of the bundle counts: one per round, and not the one this seat used last
        ebool regained = FHE.asEbool(false);
        ebool used = FHE.asEbool(false);
        euint8 last = h.lastStation[s];
        euint8 newLast = last;
        euint8[3] memory code;
        euint8 hitCode = FHE.asEuint8(ST_HIT);
        euint8 missCode = FHE.asEuint8(ST_MISS);
        euint8 unused = FHE.asEuint8(ST_UNUSED);
        for (uint8 k = 0; k < SLOTS; k++) {
            ebool tried = FHE.and(FHE.lt(h.station[s][k], UNKNOWN), FHE.and(FHE.ne(last, k), FHE.not(used)));
            used = FHE.or(used, tried);
            newLast = FHE.select(tried, FHE.asEuint8(k), newLast);
            ebool hit = FHE.and(tried, FHE.and(FHE.eq(h.station[s][k], h.faceTrait[s][k]), h.timed[s][k]));
            regained = FHE.or(regained, hit);
            code[k] = FHE.select(tried, FHE.select(hit, hitCode, missCode), unused);
        }
        h.lastStation[s] = _keep(newLast);
        // publish under the seat's avatar, not the seat
        for (uint8 a = 0; a < SEATS; a++) {
            ebool mine = FHE.eq(h.av[s], a);
            for (uint8 k = 0; k < SLOTS; k++) {
                euint8 v = FHE.select(mine, code[k], h.stationByAvatar[a][k]);
                FHE.allowThis(v);
                h.stationByAvatar[a][k] = v;
            }
        }

        // a challenge is spent when used; any HIT gives it back
        ebool can = FHE.or(FHE.and(h.canChallenge[s], FHE.not(valid)), regained);
        FHE.allowThis(can);
        FHE.allow(can, p);
        h.canChallenge[s] = can;
    }

    /// step 5: the copy (if the Copycat asked for one), the reshuffle, the glitch; then next round / meeting
    function _finishRound(uint256 roomId, Room storage r, Hidden storage h) internal {
        // the Copycat's request, obliviously: only the Copycat's copyTarget counts
        euint8 target = FHE.asEuint8(NONE);
        for (uint8 s = 0; s < SEATS; s++) target = FHE.select(h.isCopycat[s], h.copyTarget[s], target);
        // the face shown by the target avatar
        euint8 newFace = FHE.asEuint8(0);
        euint8 oldFace = FHE.asEuint8(0);
        for (uint8 q = 0; q < SEATS; q++) {
            newFace = FHE.select(FHE.eq(h.av[q], target), h.look[q], newFace);
            oldFace = FHE.select(h.isCopycat[q], h.look[q], oldFace);
        }
        // a real avatar wearing a different face (no copying yourself or a look-alike for a free trait)
        ebool copied = FHE.and(FHE.lt(target, SEATS), FHE.ne(newFace, oldFace));
        // the Copycat learns one random trait of its new face and forgets the old one
        euint8 learned = FHE.rem(FHE.randEuint8(64), SLOTS);
        euint8 unknown = FHE.asEuint8(UNKNOWN);
        euint8[3] memory newKnown;
        for (uint8 k = 0; k < SLOTS; k++) {
            newKnown[k] = FHE.select(FHE.eq(learned, k), _traitOfFace(h, newFace, k), unknown);
        }
        for (uint8 s = 0; s < SEATS; s++) {
            address p = r.players[s];
            ebool mine = FHE.and(h.isCopycat[s], copied);
            _setLook(h, s, p, FHE.select(mine, newFace, h.look[s]));
            for (uint8 k = 0; k < SLOTS; k++) {
                euint8 v = FHE.select(mine, newKnown[k], h.known[s][k]);
                FHE.allowThis(v);
                FHE.allow(v, p);
                h.known[s][k] = v;
            }
        }
        euint8 copiedFace = FHE.select(copied, newFace, FHE.asEuint8(NONE));
        FHE.allowThis(copiedFace);
        FHE.makePubliclyDecryptable(copiedFace);
        h.copiedFace = copiedFace;

        // the lanterns go out: after a copy every seat gets a fresh random avatar
        euint8[4] memory shuffled = _shuffle([h.av[0], h.av[1], h.av[2], h.av[3]]);
        euint8 none = FHE.asEuint8(NONE);
        for (uint8 s = 0; s < SEATS; s++) {
            _setAv(r, h, s, FHE.select(copied, shuffled[s], h.av[s]));
            h.lastStation[s] = _keep(FHE.select(copied, none, h.lastStation[s]));
        }
        // what each avatar looks like now
        for (uint8 a = 0; a < SEATS; a++) {
            euint8 face = FHE.asEuint8(0);
            for (uint8 s = 0; s < SEATS; s++) face = FHE.select(FHE.eq(h.av[s], a), h.look[s], face);
            _setLookOfAvatar(r, h, a, face);
        }

        // the glitch: 50% chance the Copycat's FACE flickers (every avatar wearing it). Naming the avatar would
        // hand it to the server, and would identify the Copycat even straight after a copy.
        euint8 glitch = FHE.select(FHE.randEbool(), FHE.select(copied, newFace, oldFace), FHE.asEuint8(NONE));
        FHE.allowThis(glitch);
        FHE.makePubliclyDecryptable(glitch);
        h.glitchFace = glitch;

        bytes32[12] memory stations;
        for (uint8 a = 0; a < SEATS; a++) {
            for (uint8 k = 0; k < SLOTS; k++) {
                FHE.makePubliclyDecryptable(h.stationByAvatar[a][k]);
                stations[a * SLOTS + k] = FHE.toBytes32(h.stationByAvatar[a][k]);
            }
        }
        emit RoundEnded(roomId, r.round, FHE.toBytes32(copiedFace), FHE.toBytes32(glitch), stations);

        r.step = 0;
        for (uint8 s = 0; s < SEATS; s++) r.acted[s] = false;
        if (r.round == 3 || r.round == ROUNDS) {
            _startVote(roomId, r, h);
        } else {
            _nextRound(roomId, r);
        }
    }

    function _nextRound(uint256 roomId, Room storage r) internal {
        r.phase = Phase.Playing;
        r.round += 1;
        r.deadline = uint64(block.timestamp) + r.roundSeconds;
        emit RoundStarted(roomId, r.round, r.deadline);
    }

    // ================================================================== meetings
    function _startVote(uint256 roomId, Room storage r, Hidden storage h) internal {
        r.phase = Phase.Voting;
        r.deadline = uint64(block.timestamp) + r.roundSeconds;
        euint8 zero = FHE.asEuint8(0);
        FHE.allowThis(zero);
        for (uint8 a = 0; a < SEATS; a++) h.tally[a] = zero;
        for (uint8 s = 0; s < SEATS; s++) r.voted[s] = false;
        emit VotingStarted(roomId, r.round, r.deadline);
    }

    /// @notice a sealed ballot: the avatar to send away (0..3), or NONE to skip
    function vote(uint256 roomId, externalEuint8 ballot, bytes calldata inputProof) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Voting);
        uint8 s = _seatOf(r, msg.sender);
        if (s == NONE) revert NotSeated();
        if (r.voted[s]) revert AlreadyActed();
        Hidden storage h = _hidden[roomId];
        euint8 b = FHE.fromExternal(ballot, inputProof);
        euint8 one = FHE.asEuint8(1);
        euint8 zero = FHE.asEuint8(0);
        for (uint8 a = 0; a < SEATS; a++) {
            euint8 t = FHE.add(h.tally[a], FHE.select(FHE.eq(b, a), one, zero));
            FHE.allowThis(t);
            h.tally[a] = t;
        }
        r.voted[s] = true;
        emit VoteCast(roomId, s);
        if (_allVoted(r)) _closeVote(roomId, r, h);
    }

    /// @notice close a vote whose time is up (missing ballots count as skips)
    function closeVote(uint256 roomId) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Voting);
        if (block.timestamp < r.deadline) revert RoundNotOver();
        _closeVote(roomId, r, _hidden[roomId]);
    }

    function _closeVote(uint256 roomId, Room storage r, Hidden storage h) internal {
        if (!(r.voted[0] || r.voted[1] || r.voted[2] || r.voted[3])) {
            _afterVote(roomId, r, h, NONE);
            return;
        }
        r.phase = Phase.Tallying;
        bytes32[4] memory handles;
        for (uint8 a = 0; a < SEATS; a++) {
            FHE.makePubliclyDecryptable(h.tally[a]);
            handles[a] = FHE.toBytes32(h.tally[a]);
        }
        emit TallyReady(roomId, handles);
    }

    /// @notice submit the public decryption of the four tallies (from `TallyReady`) with its KMS proof
    function resolveVote(uint256 roomId, bytes calldata tallyCleartexts, bytes calldata decryptionProof) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Tallying);
        Hidden storage h = _hidden[roomId];
        bytes32[] memory handles = new bytes32[](4);
        for (uint8 a = 0; a < SEATS; a++) handles[a] = FHE.toBytes32(h.tally[a]);
        FHE.checkSignatures(handles, tallyCleartexts, decryptionProof);
        uint8[4] memory t = abi.decode(tallyCleartexts, (uint8[4]));

        // sent away: the single most-voted avatar, with at least 2 votes
        uint8 top;
        uint8 leader = NONE;
        bool tie;
        for (uint8 a = 0; a < SEATS; a++) {
            if (t[a] > top) {
                top = t[a];
                leader = a;
                tie = false;
            } else if (t[a] == top && top > 0) {
                tie = true;
            }
        }
        _afterVote(roomId, r, h, (top >= 2 && !tie) ? leader : NONE);
    }

    function _afterVote(uint256 roomId, Room storage r, Hidden storage h, uint8 out) internal {
        r.eliminated = out;
        emit VoteResolved(roomId, r.round, out);

        if (out == NONE && r.round < ROUNDS) {
            _nextRound(roomId, r);
        } else {
            _startReveal(roomId, r, h);
        }
    }

    // ================================================================== the reveal
    function _startReveal(uint256 roomId, Room storage r, Hidden storage h) internal {
        r.phase = Phase.Revealing;
        r.deadline = uint64(block.timestamp);
        bytes32[8] memory handles;
        for (uint8 s = 0; s < SEATS; s++) {
            FHE.makePubliclyDecryptable(h.isCopycat[s]);
            FHE.makePubliclyDecryptable(h.av[s]);
            handles[s] = FHE.toBytes32(h.isCopycat[s]);
            handles[SEATS + s] = FHE.toBytes32(h.av[s]);
        }
        emit RevealReady(roomId, handles);
    }

    /// @notice submit the public decryption of every seat's role and avatar (from `RevealReady`) with its
    ///         KMS proof. Decides the winner and pays out.
    function settle(uint256 roomId, bytes calldata revealCleartexts, bytes calldata decryptionProof) external {
        Room storage r = _room(roomId);
        _expect(r, Phase.Revealing);
        Hidden storage h = _hidden[roomId];
        bytes32[] memory handles = new bytes32[](8);
        for (uint8 s = 0; s < SEATS; s++) {
            handles[s] = FHE.toBytes32(h.isCopycat[s]);
            handles[SEATS + s] = FHE.toBytes32(h.av[s]);
        }
        FHE.checkSignatures(handles, revealCleartexts, decryptionProof);
        (bool[4] memory cc, uint8[4] memory av) = abi.decode(revealCleartexts, (bool[4], uint8[4]));

        uint8 ccSeat = NONE;
        for (uint8 s = 0; s < SEATS; s++) if (cc[s]) ccSeat = s;
        bool crewWon = r.eliminated != NONE && ccSeat != NONE && av[ccSeat] == r.eliminated;
        r.winner = crewWon ? Winner.Crew : Winner.Copycat;
        r.copycatSeat = ccSeat;
        r.phase = Phase.Done;

        if (r.stake > 0) {
            uint64 pot = r.stake * SEATS;
            if (crewWon) {
                uint64 share = pot / 3;
                uint64 dust = pot - share * 3;
                bool first = true;
                for (uint8 s = 0; s < SEATS; s++) {
                    if (s == ccSeat) continue;
                    _pay(r.players[s], FHE.asEuint64(first ? share + dust : share));
                    first = false;
                }
            } else {
                _pay(r.players[ccSeat], FHE.asEuint64(pot));
            }
        }
        emit GameOver(roomId, r.winner, ccSeat, r.eliminated);
    }

    /// @notice cancel a game nobody has advanced for STALL_GRACE past its deadline; every stake is refunded
    function claimTimeout(uint256 roomId) external {
        Room storage r = _room(roomId);
        if (r.phase == Phase.Lobby || r.phase == Phase.Done || r.phase == Phase.None) revert NotStalled();
        if (block.timestamp < uint256(r.deadline) + STALL_GRACE) revert NotStalled();
        r.phase = Phase.Done;
        r.winner = Winner.Cancelled;
        if (r.stake > 0) {
            Hidden storage h = _hidden[roomId];
            for (uint8 s = 0; s < SEATS; s++) _pay(r.players[s], h.deposit[s]);
        }
        emit GameOver(roomId, Winner.Cancelled, NONE, r.eliminated);
    }

    // ================================================================== views
    struct RoomView {
        address host;
        address[4] players;
        uint8 seats;
        Phase phase;
        uint8 round;
        uint8 step;
        uint32 roundSeconds;
        uint64 stake;
        uint64 deadline;
        bool[4] acted;
        bool[4] voted;
        uint8 eliminated;
        Winner winner;
        uint8 copycatSeat;
    }

    function getRoom(uint256 roomId) external view returns (RoomView memory v) {
        Room storage r = _rooms[roomId];
        v = RoomView(
            r.host,
            r.players,
            r.seats,
            r.phase,
            r.round,
            r.step,
            r.roundSeconds,
            r.stake,
            r.deadline,
            r.acted,
            r.voted,
            r.eliminated,
            r.winner,
            r.copycatSeat
        );
    }

    /// handles a seat may decrypt for itself (user decryption)
    struct SeatHandles {
        bytes32 isCopycat;
        bytes32 avatar;
        bytes32 look;
        bytes32[3] known;
        bytes32 canChallenge;
        bytes32 challenged;
        bytes32 challengeResult;
    }

    function getSeatHandles(uint256 roomId, uint8 seat) external view returns (SeatHandles memory v) {
        Hidden storage h = _hidden[roomId];
        v.isCopycat = FHE.toBytes32(h.isCopycat[seat]);
        v.avatar = FHE.toBytes32(h.av[seat]);
        v.look = FHE.toBytes32(h.look[seat]);
        for (uint8 k = 0; k < SLOTS; k++) v.known[k] = FHE.toBytes32(h.known[seat][k]);
        v.canChallenge = FHE.toBytes32(h.canChallenge[seat]);
        v.challenged = FHE.toBytes32(h.challenged[seat]);
        v.challengeResult = FHE.toBytes32(h.challengeResult[seat]);
    }

    /// what each avatar looks like (decryptable by the four players)
    function getAvatarLooks(uint256 roomId) external view returns (bytes32[4] memory v) {
        Hidden storage h = _hidden[roomId];
        for (uint8 a = 0; a < SEATS; a++) v[a] = FHE.toBytes32(h.lookOfAvatar[a]);
    }

    /// last round's public results: copied face, glitching face, station codes [avatar*3 + station]
    function getRoundResults(uint256 roomId) external view returns (bytes32 copiedFace, bytes32 glitchFace, bytes32[12] memory stations) {
        Hidden storage h = _hidden[roomId];
        copiedFace = FHE.toBytes32(h.copiedFace);
        glitchFace = FHE.toBytes32(h.glitchFace);
        for (uint8 a = 0; a < SEATS; a++) {
            for (uint8 k = 0; k < SLOTS; k++) stations[a * SLOTS + k] = FHE.toBytes32(h.stationByAvatar[a][k]);
        }
    }

    function getPaidHandles(uint256 roomId) external view returns (bytes32[4] memory v) {
        Hidden storage h = _hidden[roomId];
        for (uint8 s = 0; s < SEATS; s++) v[s] = FHE.toBytes32(h.paid[s]);
    }

    function getTallyHandles(uint256 roomId) external view returns (bytes32[4] memory v) {
        Hidden storage h = _hidden[roomId];
        for (uint8 a = 0; a < SEATS; a++) v[a] = FHE.toBytes32(h.tally[a]);
    }

    function getRevealHandles(uint256 roomId) external view returns (bytes32[8] memory v) {
        Hidden storage h = _hidden[roomId];
        for (uint8 s = 0; s < SEATS; s++) {
            v[s] = FHE.toBytes32(h.isCopycat[s]);
            v[SEATS + s] = FHE.toBytes32(h.av[s]);
        }
    }

    // ================================================================== helpers
    function _room(uint256 roomId) internal view returns (Room storage r) {
        r = _rooms[roomId];
        if (r.phase == Phase.None) revert BadRoom();
    }

    function _expect(Room storage r, Phase p) internal view {
        if (r.phase != p) revert WrongPhase(p, r.phase);
    }

    function _seatOf(Room storage r, address who) internal view returns (uint8) {
        for (uint8 s = 0; s < r.seats; s++) if (r.players[s] == who) return s;
        return NONE;
    }

    function _allActed(Room storage r) internal view returns (bool) {
        return r.acted[0] && r.acted[1] && r.acted[2] && r.acted[3];
    }

    function _allVoted(Room storage r) internal view returns (bool) {
        return r.voted[0] && r.voted[1] && r.voted[2] && r.voted[3];
    }

    function _keep(euint8 v) internal returns (euint8) {
        FHE.allowThis(v);
        return v;
    }

    /// trait `slot` of an encrypted face (0..3)
    function _traitOfFace(Hidden storage h, euint8 face, uint8 slot) internal returns (euint8 t) {
        t = h.traits[0][slot];
        for (uint8 f = 1; f < SEATS; f++) t = FHE.select(FHE.eq(face, f), h.traits[f][slot], t);
    }

    function _setAv(Room storage r, Hidden storage h, uint8 s, euint8 v) internal {
        FHE.allowThis(v);
        FHE.allow(v, r.players[s]);
        if (gameServer != address(0)) FHE.allow(v, gameServer);
        h.av[s] = v;
    }

    function _setLook(Hidden storage h, uint8 s, address p, euint8 v) internal {
        FHE.allowThis(v);
        FHE.allow(v, p);
        h.look[s] = v;
    }

    function _setLookOfAvatar(Room storage r, Hidden storage h, uint8 a, euint8 v) internal {
        FHE.allowThis(v);
        for (uint8 s = 0; s < SEATS; s++) FHE.allow(v, r.players[s]);
        h.lookOfAvatar[a] = v;
    }

    /// uniformly random permutation of four encrypted values (Fisher-Yates with encrypted indices)
    function _shuffle(euint8[4] memory x) internal returns (euint8[4] memory) {
        // i = 3: j in 0..3
        _swapWithRandom(x, 3, FHE.randEuint8(4));
        // i = 2: j in 0..2 (3 isn't a power of two: 64 mod 3 leaves a 22/21/21 split)
        _swapWithRandom(x, 2, FHE.rem(FHE.randEuint8(64), 3));
        // i = 1: j in 0..1
        _swapWithRandom(x, 1, FHE.randEuint8(2));
        return x;
    }

    function _swapWithRandom(euint8[4] memory x, uint8 i, euint8 j) internal {
        for (uint8 k = 0; k < i; k++) {
            ebool c = FHE.eq(j, k);
            euint8 xi = x[i];
            x[i] = FHE.select(c, x[k], xi);
            x[k] = FHE.select(c, xi, x[k]);
        }
    }

    function _pay(address to, euint64 amount) internal {
        FHE.allowTransient(amount, address(stakeToken));
        stakeToken.confidentialTransfer(to, amount);
    }
}
