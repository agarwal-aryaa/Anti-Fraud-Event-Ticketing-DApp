// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract EventTicketing {
    enum Role { NONE, ORGANIZER, VERIFIER }
    uint8 public constant STATUS_VALID = 0;
    uint8 public constant STATUS_NOT_FOUND = 1;
    uint8 public constant STATUS_ALREADY_REDEEMED = 2;
    uint8 public constant STATUS_OWNER_MISMATCH = 3;
    uint8 public constant STATUS_EVENT_CANCELLED = 4;
    uint8 public constant STATUS_HASH_MISMATCH = 5;

    struct EventInfo {
        uint256 id;
        address organizer;
        string name;
        uint256 price;
        uint256 maxTickets;
        uint256 sold;
        uint256 redeemed;
        uint256 startTime;
        bool cancelled;
        bool salesOpen;
    }

    struct Ticket {
        uint256 id;
        uint256 eventId;
        address owner;
        bytes32 ticketHash;
        uint64 issuedAt;
        uint64 redeemedAt;
        address redeemedBy;
        bool exists;
    }

    address public admin;
    mapping(address => bool) public isOrganizer;
    mapping(address => bool) public isVerifier;

    uint256 public eventCount;
    uint256 public ticketCount;
    uint256 public MAX_PER_WALLET = 6;
    uint256 public maxSupplyLimit = 100000;
    uint256 public maxNameLength = 120;

    mapping(uint256 => EventInfo) private events_;
    mapping(uint256 => Ticket) private tickets_;
    mapping(address => uint256[]) private ownedTickets_;
    mapping(uint256 => uint256[]) private eventTickets_;
    mapping(uint256 => mapping(address => uint256)) public purchasedBy;
    mapping(address => uint256) public proceeds;

    bool private locked;

    event RoleGranted(address indexed account, Role role, address indexed by);
    event RoleRevoked(address indexed account, Role role, address indexed by);
    event EventCreated(uint256 indexed eventId, address indexed organizer, string name, uint256 price, uint256 maxTickets, uint256 startTime);
    event EventUpdated(uint256 indexed eventId, uint256 price, uint256 maxTickets, bool salesOpen);
    event EventNameUpdated(uint256 indexed eventId, string name);
    event EventStartTimeUpdated(uint256 indexed eventId, uint256 startTime);
    event LimitsUpdated(uint256 maxPerWallet, uint256 maxSupplyLimit, uint256 maxNameLength);
    event EventCancelled(uint256 indexed eventId);
    event TicketIssued(uint256 indexed ticketId, uint256 indexed eventId, address indexed owner, bytes32 ticketHash, bool paid);
    event TicketRedeemed(uint256 indexed ticketId, uint256 indexed eventId, address indexed verifier, address owner);
    event ProceedsWithdrawn(address indexed organizer, uint256 amount);

    modifier onlyAdmin() { require(msg.sender == admin, "Only admin"); _; }
    modifier onlyOrganizer() { require(isOrganizer[msg.sender], "Only organizer"); _; }
    modifier onlyVerifier() { require(isVerifier[msg.sender], "Only verifier"); _; }
    modifier eventExists(uint256 id) { require(id > 0 && id <= eventCount, "Event not found"); _; }
    modifier nonReentrant() { require(!locked, "Reentrancy"); locked = true; _; locked = false; }

    constructor() { admin = msg.sender; }

    function grantRole(address account, Role role) external onlyAdmin {
        require(account != address(0), "Zero address");
        if (role == Role.ORGANIZER) isOrganizer[account] = true;
        else if (role == Role.VERIFIER) isVerifier[account] = true;
        else revert("Invalid role");
        emit RoleGranted(account, role, msg.sender);
    }

    function revokeRole(address account, Role role) external onlyAdmin {
        if (role == Role.ORGANIZER) isOrganizer[account] = false;
        else if (role == Role.VERIFIER) isVerifier[account] = false;
        else revert("Invalid role");
        emit RoleRevoked(account, role, msg.sender);
    }

    function transferAdmin(address newAdmin) external onlyAdmin {
        require(newAdmin != address(0), "Zero address");
        admin = newAdmin;
    }


    function setMaxPerWallet(uint256 value) external onlyAdmin {
        require(value > 0, "Bad value");
        MAX_PER_WALLET = value;
        _emitLimits();
    }

    function setMaxSupplyLimit(uint256 value) external onlyAdmin {
        require(value > 0, "Bad value");
        maxSupplyLimit = value;
        _emitLimits();
    }

    function setMaxNameLength(uint256 value) external onlyAdmin {
        require(value > 0, "Bad value");
        maxNameLength = value;
        _emitLimits();
    }

    function getLimits() external view returns (uint256 perWallet, uint256 supply, uint256 nameLength) {
        return (MAX_PER_WALLET, maxSupplyLimit, maxNameLength);
    }

    function _emitLimits() private {
        emit LimitsUpdated(MAX_PER_WALLET, maxSupplyLimit, maxNameLength);
    }

    function createEvent(string calldata name, uint256 price, uint256 maxTickets, uint256 startTime)
        external onlyOrganizer returns (uint256 id)
    {
        require(bytes(name).length > 0 && bytes(name).length <= maxNameLength, "Bad name");
        require(maxTickets > 0 && maxTickets <= maxSupplyLimit, "Bad supply");
        require(startTime > block.timestamp, "Start must be in future");
        id = ++eventCount;
        events_[id] = EventInfo(id, msg.sender, name, price, maxTickets, 0, 0, startTime, false, true);
        emit EventCreated(id, msg.sender, name, price, maxTickets, startTime);
    }

    function updateEvent(uint256 id, uint256 price, uint256 maxTickets, bool salesOpen) external eventExists(id) {
        EventInfo storage e = _editable(id);
        require(maxTickets >= e.sold && maxTickets > 0 && maxTickets <= maxSupplyLimit, "Supply below sold");
        e.price = price;
        e.maxTickets = maxTickets;
        e.salesOpen = salesOpen;
        _emitUpdated(e);
    }

    function cancelEvent(uint256 id) external eventExists(id) {
        EventInfo storage e = events_[id];
        require(msg.sender == e.organizer || msg.sender == admin, "Not authorized");
        require(!e.cancelled, "Already cancelled");
        e.cancelled = true;
        e.salesOpen = false;
        emit EventCancelled(id);
    }

    function setEventPrice(uint256 id, uint256 price) external eventExists(id) {
        EventInfo storage e = _editable(id);
        e.price = price;
        _emitUpdated(e);
    }

    function setMaxTickets(uint256 id, uint256 maxTickets) external eventExists(id) {
        EventInfo storage e = _editable(id);
        require(maxTickets >= e.sold && maxTickets > 0 && maxTickets <= maxSupplyLimit, "Supply below sold");
        e.maxTickets = maxTickets;
        _emitUpdated(e);
    }

    function setSalesOpen(uint256 id, bool salesOpen) external eventExists(id) {
        EventInfo storage e = _editable(id);
        e.salesOpen = salesOpen;
        _emitUpdated(e);
    }

    function setEventName(uint256 id, string calldata name) external eventExists(id) {
        EventInfo storage e = _editable(id);
        require(e.sold == 0, "Tickets already issued");
        require(bytes(name).length > 0 && bytes(name).length <= maxNameLength, "Bad name");
        e.name = name;
        emit EventNameUpdated(id, name);
    }

    function setStartTime(uint256 id, uint256 startTime) external eventExists(id) {
        EventInfo storage e = _editable(id);
        require(e.sold == 0, "Tickets already issued");
        require(startTime > block.timestamp, "Start must be in future");
        e.startTime = startTime;
        emit EventStartTimeUpdated(id, startTime);
    }

    function _editable(uint256 id) private view returns (EventInfo storage e) {
        e = events_[id];
        require(msg.sender == e.organizer, "Not event organizer");
        require(!e.cancelled, "Event cancelled");
    }

    function _emitUpdated(EventInfo storage e) private {
        emit EventUpdated(e.id, e.price, e.maxTickets, e.salesOpen);
    }

    function buyTicket(uint256 eventId) external payable eventExists(eventId) nonReentrant returns (uint256) {
        EventInfo storage e = events_[eventId];
        require(!e.cancelled && e.salesOpen, "Sales closed");
        require(block.timestamp < e.startTime, "Event already started");
        require(msg.value == e.price, "Incorrect payment");
        require(purchasedBy[eventId][msg.sender] < MAX_PER_WALLET, "Wallet limit reached");
        purchasedBy[eventId][msg.sender] += 1;
        proceeds[e.organizer] += msg.value;
        return _mint(e, msg.sender, true);
    }

    function issueTicket(uint256 eventId, address to) external eventExists(eventId) returns (uint256) {
        EventInfo storage e = _editable(eventId);
        require(to != address(0), "Zero address");
        return _mint(e, to, false);
    }

    function _mint(EventInfo storage e, address to, bool paid) private returns (uint256 tid) {
        require(e.sold < e.maxTickets, "Sold out");
        e.sold += 1;
        tid = ++ticketCount;
        bytes32 h = keccak256(abi.encodePacked(address(this), block.chainid, tid, e.id, to, block.timestamp, blockhash(block.number - 1)));
        tickets_[tid] = Ticket(tid, e.id, to, h, uint64(block.timestamp), 0, address(0), true);
        ownedTickets_[to].push(tid);
        eventTickets_[e.id].push(tid);
        emit TicketIssued(tid, e.id, to, h, paid);
    }

    function withdrawProceeds() external nonReentrant {
        uint256 amt = proceeds[msg.sender];
        require(amt > 0, "Nothing to withdraw");
        proceeds[msg.sender] = 0;
        (bool ok, ) = payable(msg.sender).call{value: amt}("");
        require(ok, "Transfer failed");
        emit ProceedsWithdrawn(msg.sender, amt);
    }


    function verifyTicket(uint256 ticketId, address claimedOwner, bytes32 claimedHash)
        public view returns (uint8 status, uint256 eventId, address owner)
    {
        Ticket storage t = tickets_[ticketId];
        if (!t.exists) return (STATUS_NOT_FOUND, 0, address(0));
        if (t.ticketHash != claimedHash) return (STATUS_HASH_MISMATCH, t.eventId, t.owner);
        if (t.owner != claimedOwner) return (STATUS_OWNER_MISMATCH, t.eventId, t.owner);
        if (events_[t.eventId].cancelled) return (STATUS_EVENT_CANCELLED, t.eventId, t.owner);
        if (t.redeemedAt != 0) return (STATUS_ALREADY_REDEEMED, t.eventId, t.owner);
        return (STATUS_VALID, t.eventId, t.owner);
    }

    function redeemTicket(uint256 ticketId, address claimedOwner, bytes32 claimedHash) external onlyVerifier {
        (uint8 status, uint256 eventId, ) = verifyTicket(ticketId, claimedOwner, claimedHash);
        require(status != STATUS_NOT_FOUND, "Ticket not found");
        require(status != STATUS_HASH_MISMATCH, "Ticket hash mismatch");
        require(status != STATUS_OWNER_MISMATCH, "Owner mismatch");
        require(status != STATUS_EVENT_CANCELLED, "Event cancelled");
        require(status != STATUS_ALREADY_REDEEMED, "Already redeemed");
        Ticket storage t = tickets_[ticketId];
        t.redeemedAt = uint64(block.timestamp);
        t.redeemedBy = msg.sender;
        events_[eventId].redeemed += 1;
        emit TicketRedeemed(ticketId, eventId, msg.sender, t.owner);
    }

    function getEventInfo(uint256 id) public view eventExists(id) returns (EventInfo memory) { return events_[id]; }
    function getEventName(uint256 id) external view eventExists(id) returns (string memory) { return events_[id].name; }
    function getEventPrice(uint256 id) external view eventExists(id) returns (uint256) { return events_[id].price; }
    function getMaxTickets(uint256 id) external view eventExists(id) returns (uint256) { return events_[id].maxTickets; }
    function getTicketsSold(uint256 id) external view eventExists(id) returns (uint256) { return events_[id].sold; }
    function getStartTime(uint256 id) external view eventExists(id) returns (uint256) { return events_[id].startTime; }
    function isSalesOpen(uint256 id) external view eventExists(id) returns (bool) { return events_[id].salesOpen; }
    function getTicketsRemaining(uint256 id) external view eventExists(id) returns (uint256) {
        return events_[id].maxTickets - events_[id].sold;
    }
    function getTicketInfo(uint256 id) public view returns (Ticket memory) {
        require(tickets_[id].exists, "Ticket not found");
        return tickets_[id];
    }
    function getTicketHash(uint256 id) external view returns (bytes32) { return getTicketInfo(id).ticketHash; }
    function ticketsOf(address owner) external view returns (uint256[] memory) { return ownedTickets_[owner]; }
    function ticketsOfEvent(uint256 id) external view returns (uint256[] memory) { return eventTickets_[id]; }
    function ownerOf(uint256 ticketId) external view returns (address) {
        require(tickets_[ticketId].exists, "Ticket not found");
        return tickets_[ticketId].owner;
    }
}