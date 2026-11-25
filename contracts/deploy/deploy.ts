import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

// Deploys CopycatGame. STAKE_TOKEN = an ERC-7984 token address; if unset, deploys our own
// faucet token (TestToken) and uses it. GAME_SERVER = the address of the server that routes movement.
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  let token = process.env.STAKE_TOKEN;
  if (!token) {
    const t = await deploy("TestToken", { from: deployer, log: true });
    token = t.address;
  }
  const server = process.env.GAME_SERVER;
  if (!server) throw new Error("Set GAME_SERVER to the game server's address (must not be a player's wallet)");
  const game = await deploy("CopycatGame", { from: deployer, args: [token, server], log: true });
  console.log(`CopycatGame: ${game.address}`);
  console.log(`Stake token: ${token}`);
};
export default func;
func.id = "deploy_copycat";
func.tags = ["CopycatGame"];
