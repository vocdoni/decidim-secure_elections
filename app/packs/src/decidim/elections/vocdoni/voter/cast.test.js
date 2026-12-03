/* global jest */

import { castQuestion } from "src/decidim/elections/vocdoni/voter/cast";

const CSP_PROOF_TYPES_MOCK = ["ECDSA", "ECDSA_PIDSALTED", "ECDSA_BLIND", "ECDSA_BLIND_PIDSALTED"];

jest.mock("@vocdoni/api-voting", () => ({
  EphemeralSigner: jest.fn(() => ({ address: "0xabc" })),
  CSP_PROOF_TYPES: CSP_PROOF_TYPES_MOCK
}));

jest.mock("src/decidim/elections/vocdoni/voter/ballot", () => ({
  encodeChoices: jest.fn(() => [1])
}));

describe("castQuestion", () => {
  it("votes with the whole CSP sign result", async () => {
    const signed = {
      signature: "0xsig",
      weight: "0x01",
      proofType: "ECDSA_BLIND",
      weightKey: "0x02aa",
      weightCertificate: "0xbb"
    };
    const client = {
      processes: {
        getQuestion: jest.fn().mockResolvedValue({ id: "q1", secretUntilTheEnd: false }),
        sign: jest.fn().mockResolvedValue(signed)
      },
      jobs: {
        waitFor: jest.fn().mockResolvedValue({ status: "completed", result: { voteID: "0xnull" } })
      }
    };
    const votingClient = { vote: jest.fn().mockResolvedValue("job-1") };

    await expect(castQuestion({
      client,
      votingClient,
      processId: "p1",
      chainId: "vocdoni/LTS/1",
      authToken: "tok",
      questionId: "q1",
      upstreamId: "0xe1",
      selectedValues: [1],
      timings: { keyPollIntervalMs: 1, keyPollTimeoutMs: 1, jobIntervalMs: 1, jobTimeoutMs: 1 }
    })).resolves.toEqual({ nullifier: "0xnull" });

    expect(votingClient.vote).toHaveBeenCalledWith(expect.objectContaining({
      processId: "0xe1",
      chainId: "vocdoni/LTS/1",
      choices: [1],
      csp: signed
    }));
    expect(votingClient.vote.mock.calls[0][0]).not.toHaveProperty("cspSignature");

    // saas-backend gates V3 sign calls on proofTypes; it must always be declared.
    expect(client.processes.sign).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ proofTypes: CSP_PROOF_TYPES_MOCK })
    );
  });
});
