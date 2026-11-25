// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @notice an ERC-7984 token with a public faucet, for tests (and for Sepolia if no stake token is configured)
contract TestToken is ZamaEthereumConfig, ERC7984 {
    constructor() ERC7984("Copycat Chips", "cCHIP", "") {}

    function faucet(address to, uint64 amount) external returns (euint64) {
        return _mint(to, FHE.asEuint64(amount));
    }
}
