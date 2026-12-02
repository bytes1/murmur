/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/murmur.json`.
 */
export type Murmur = {
  "address": "A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f",
  "metadata": {
    "name": "murmur",
    "version": "0.2.0",
    "spec": "0.1.0",
    "description": "Murmur foundational governance, attestation, and PREDICT pm-AMM PDA authority program (Part 04 frozen layouts)"
  },
  "instructions": [
    {
      "name": "createMarket",
      "docs": [
        "Creates a governed PREDICT pm-AMM binary market owned by Murmur's per-market zero-data",
        "System Program-owned signer PDA (`[b\"market_authority\", market_seed]`) and atomically",
        "initializes the frozen `MarketRecord` PDA (`[b\"market_record\", market_seed]`).",
        "",
        "Does NOT initialize a challenge bond vault; lazy bond vault initialization is deferred to Part 10."
      ],
      "discriminator": [
        103,
        226,
        97,
        235,
        200,
        188,
        251,
        254
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "Pays SOL rent for `market_record` and bounded SOL funding for `market_authority`.",
            "May be identical to `creator` or a separate funding signer."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "creator",
          "docs": [
            "Authorized execution agent with active CREATE capability attestation."
          ],
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "creatorAttestation",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              }
            ]
          }
        },
        {
          "name": "marketRecord",
          "docs": [
            "Immutable governance & oracle state PDA (unique per `market_seed`)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116,
                  95,
                  114,
                  101,
                  99,
                  111,
                  114,
                  100
                ]
              },
              {
                "kind": "arg",
                "path": "args.marketSeed"
              }
            ]
          }
        },
        {
          "name": "marketAuthority",
          "docs": [
            "Per-market zero-data System Program-owned signer PDA for PREDICT CPI."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104,
                  111,
                  114,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "arg",
                "path": "args.marketSeed"
              }
            ]
          }
        },
        {
          "name": "upstreamMarket",
          "writable": true
        },
        {
          "name": "collateralMint"
        },
        {
          "name": "yesMint",
          "writable": true
        },
        {
          "name": "noMint",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "yesMetadata",
          "writable": true
        },
        {
          "name": "noMetadata",
          "writable": true
        },
        {
          "name": "predictProgram"
        },
        {
          "name": "tokenMetadataProgram",
          "address": "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "rent",
          "address": "SysvarRent111111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createMarketArgs"
            }
          }
        }
      ]
    },
    {
      "name": "initializeConfig",
      "docs": [
        "One-time initialization of the singleton `ProtocolConfig` PDA.",
        "Pins official PREDICT pm-AMM, devnet mUSDC, classic SPL Token, and frozen `PDA` authority mode."
      ],
      "discriminator": [
        208,
        127,
        21,
        1,
        194,
        190,
        196,
        70
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "initializeConfigArgs"
            }
          }
        }
      ]
    },
    {
      "name": "updateConfig",
      "docs": [
        "Admin-only prospective config update. Cannot mutate upstream program/mint/authority mode",
        "and cannot alter snapshotted rules, councils, or outcomes of existing markets."
      ],
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "updateConfigArgs"
            }
          }
        }
      ]
    },
    {
      "name": "upsertAgentAttestation",
      "docs": [
        "Attester-only upsert of a short-lived Concordium -> Solana `AgentAttestation`.",
        "Enforces strictly monotonic `revision` to block stale-revision reactivation of revoked wallets."
      ],
      "discriminator": [
        225,
        217,
        153,
        47,
        243,
        148,
        210,
        66
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "attester",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  116,
                  111,
                  99,
                  111,
                  108,
                  95,
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "attestation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "arg",
                "path": "args.wallet"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "upsertAgentAttestationArgs"
            }
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "agentAttestation",
      "discriminator": [
        46,
        113,
        52,
        95,
        25,
        14,
        49,
        159
      ]
    },
    {
      "name": "marketRecord",
      "discriminator": [
        94,
        211,
        91,
        230,
        184,
        177,
        170,
        100
      ]
    },
    {
      "name": "protocolConfig",
      "discriminator": [
        207,
        91,
        250,
        28,
        152,
        179,
        215,
        209
      ]
    }
  ],
  "events": [
    {
      "name": "agentAttestationUpserted",
      "discriminator": [
        139,
        162,
        131,
        121,
        121,
        238,
        203,
        231
      ]
    },
    {
      "name": "configInitialized",
      "discriminator": [
        181,
        49,
        200,
        156,
        19,
        167,
        178,
        91
      ]
    },
    {
      "name": "configUpdated",
      "discriminator": [
        40,
        241,
        230,
        122,
        11,
        19,
        198,
        194
      ]
    },
    {
      "name": "marketCreated",
      "discriminator": [
        88,
        184,
        130,
        231,
        226,
        84,
        6,
        58
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "Unauthorized caller for privileged instruction"
    },
    {
      "code": 6001,
      "name": "invalidPubkey",
      "msg": "Invalid default or zero public key provided"
    },
    {
      "code": 6002,
      "name": "invalidUpstreamProgram",
      "msg": "Upstream program ID does not match verified PREDICT pm-AMM"
    },
    {
      "code": 6003,
      "name": "invalidCollateralMint",
      "msg": "Collateral mint does not match verified devnet mUSDC"
    },
    {
      "code": 6004,
      "name": "invalidTokenProgram",
      "msg": "Token program does not match verified classic SPL Token program"
    },
    {
      "code": 6005,
      "name": "invalidTreasuryAta",
      "msg": "Treasury collateral ATA does not match canonical SPL ATA derivation"
    },
    {
      "code": 6006,
      "name": "unsupportedAuthorityMode",
      "msg": "Unsupported or mismatched market authority mode"
    },
    {
      "code": 6007,
      "name": "invalidConfigBounds",
      "msg": "Invalid protocol window or bond configuration bounds"
    },
    {
      "code": 6008,
      "name": "creationPaused",
      "msg": "Market creation is currently paused by protocol config"
    },
    {
      "code": 6009,
      "name": "invalidAttestationCommitment",
      "msg": "Attestation identity hash or registry commitment cannot be all zeros"
    },
    {
      "code": 6010,
      "name": "invalidCapabilityMask",
      "msg": "Attestation capability mask is empty or contains unknown bits"
    },
    {
      "code": 6011,
      "name": "staleAttestationRevision",
      "msg": "Attestation revision must be strictly greater than existing revision"
    },
    {
      "code": 6012,
      "name": "invalidAttestationWallet",
      "msg": "Attestation wallet does not match PDA seed"
    },
    {
      "code": 6013,
      "name": "attestationInactive",
      "msg": "Agent attestation is inactive or revoked"
    },
    {
      "code": 6014,
      "name": "attestationExpired",
      "msg": "Agent attestation has expired"
    },
    {
      "code": 6015,
      "name": "missingCapability",
      "msg": "Agent attestation lacks required capability for this action"
    },
    {
      "code": 6016,
      "name": "invalidMarketSeed",
      "msg": "Market seed cannot be all zeros"
    },
    {
      "code": 6017,
      "name": "invalidRulesHash",
      "msg": "Market rules hash cannot be all zeros"
    },
    {
      "code": 6018,
      "name": "invalidMarketName",
      "msg": "Market name must be 1..=64 UTF-8 bytes"
    },
    {
      "code": 6019,
      "name": "invalidInitialPrice",
      "msg": "Initial price must be 0 (50/50) or 100..=9900 bps"
    },
    {
      "code": 6020,
      "name": "invalidEndTimestamp",
      "msg": "Market end timestamp must be at least 300 seconds in the future"
    },
    {
      "code": 6021,
      "name": "invalidObservationTimestamp",
      "msg": "Observation timestamp must be at or after trading end timestamp"
    },
    {
      "code": 6022,
      "name": "invalidFundingAmount",
      "msg": "Authority funding lamports out of configured bounded range"
    },
    {
      "code": 6023,
      "name": "invalidOracleCouncil",
      "msg": "Oracle council must contain three distinct non-default members"
    },
    {
      "code": 6024,
      "name": "appealAuthorityConflict",
      "msg": "Appeal authority cannot be one of the market's three oracle voters"
    },
    {
      "code": 6025,
      "name": "invalidUpstreamPda",
      "msg": "Derived upstream PREDICT PDA account does not match market ID"
    },
    {
      "code": 6026,
      "name": "invalidChallengeWindow",
      "msg": "Challenge window is outside protocol config bounds"
    },
    {
      "code": 6027,
      "name": "invalidLifecycleWindow",
      "msg": "Vote or appeal window is outside safe bounds"
    },
    {
      "code": 6028,
      "name": "invalidChallengeBond",
      "msg": "Challenge bond amount must be strictly positive"
    },
    {
      "code": 6029,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow or underflow"
    },
    {
      "code": 6030,
      "name": "invalidWinningSide",
      "msg": "Invalid winning side for upstream resolution"
    }
  ],
  "types": [
    {
      "name": "agentAttestation",
      "docs": [
        "Concordium -> Solana trusted agent attestation PDA (`[b\"agent_attestation\", wallet]`).",
        "Strictly monotonic `revision` prevents stale replay from reactivating a revoked agent."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "wallet",
            "type": "pubkey"
          },
          {
            "name": "identityHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "registryCommitment",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "capabilityMask",
            "type": "u32"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "revision",
            "type": "u64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          }
        ]
      }
    },
    {
      "name": "agentAttestationUpserted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "wallet",
            "type": "pubkey"
          },
          {
            "name": "capabilityMask",
            "type": "u32"
          },
          {
            "name": "revision",
            "type": "u64"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "authorityMode",
      "docs": [
        "Frozen authority mode enum (Part 02 decided `Pda`; `TrustedSigner` preserved for schema completeness).",
        "NEVER reorder variants after Part 04 deployment (Borsh assigns 0, 1 in declaration order)."
      ],
      "repr": {
        "kind": "rust"
      },
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "pda"
          },
          {
            "name": "trustedSigner"
          }
        ]
      }
    },
    {
      "name": "configInitialized",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "attester",
            "type": "pubkey"
          },
          {
            "name": "appealAuthority",
            "type": "pubkey"
          },
          {
            "name": "treasuryWallet",
            "type": "pubkey"
          },
          {
            "name": "upstreamProgram",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "authorityMode",
            "type": {
              "defined": {
                "name": "authorityMode"
              }
            }
          }
        ]
      }
    },
    {
      "name": "configUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "attester",
            "type": "pubkey"
          },
          {
            "name": "appealAuthority",
            "type": "pubkey"
          },
          {
            "name": "creationPaused",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "createMarketArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketSeed",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "marketId",
            "type": "u64"
          },
          {
            "name": "endTs",
            "type": "i64"
          },
          {
            "name": "observationTs",
            "type": "i64"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "initialPriceBps",
            "type": "u16"
          },
          {
            "name": "rulesHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "oracleMembers",
            "type": {
              "array": [
                "pubkey",
                3
              ]
            }
          },
          {
            "name": "challengeWindowSeconds",
            "docs": [
              "Pass 0 to use `ProtocolConfig.default_challenge_window_seconds`."
            ],
            "type": "i64"
          },
          {
            "name": "initialVoteWindowSeconds",
            "docs": [
              "Pass 0 to use `ProtocolConfig.default_initial_vote_window_seconds`."
            ],
            "type": "i64"
          },
          {
            "name": "appealWindowSeconds",
            "docs": [
              "Pass 0 to use `ProtocolConfig.default_appeal_window_seconds`."
            ],
            "type": "i64"
          },
          {
            "name": "challengeBondMicro",
            "docs": [
              "Pass 0 to use `ProtocolConfig.default_challenge_bond_micro`."
            ],
            "type": "u64"
          },
          {
            "name": "authorityFundLamports",
            "type": "u64"
          },
          {
            "name": "isQaMarket",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "initializeConfigArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "attester",
            "type": "pubkey"
          },
          {
            "name": "appealAuthority",
            "type": "pubkey"
          },
          {
            "name": "treasuryWallet",
            "type": "pubkey"
          },
          {
            "name": "treasuryCollateralAta",
            "type": "pubkey"
          },
          {
            "name": "upstreamProgram",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "tokenProgram",
            "type": "pubkey"
          },
          {
            "name": "authorityMode",
            "type": {
              "defined": {
                "name": "authorityMode"
              }
            }
          },
          {
            "name": "minChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "maxChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultInitialVoteWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultAppealWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultChallengeBondMicro",
            "type": "u64"
          },
          {
            "name": "maxAuthorityFundLamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "marketCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "marketRecord",
            "type": "pubkey"
          },
          {
            "name": "upstreamMarket",
            "type": "pubkey"
          },
          {
            "name": "upstreamMarketId",
            "type": "u64"
          },
          {
            "name": "marketSeed",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "marketAuthority",
            "type": "pubkey"
          },
          {
            "name": "rulesHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "endTs",
            "type": "i64"
          },
          {
            "name": "observationTs",
            "type": "i64"
          },
          {
            "name": "isQaMarket",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "marketRecord",
      "docs": [
        "Per-market Murmur governance & oracle state PDA (`[b\"market_record\", market_seed]`).",
        "Strictly separate from the zero-data System Program-owned `[b\"market_authority\", market_seed]` PDA.",
        "All Part 10 voting, challenge, appeal, and settlement fields are frozen here in Part 04."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "upstreamMarket",
            "type": "pubkey"
          },
          {
            "name": "upstreamMarketId",
            "type": "u64"
          },
          {
            "name": "marketSeed",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "authorityPubkey",
            "type": "pubkey"
          },
          {
            "name": "authorityBump",
            "type": "u8"
          },
          {
            "name": "authorityMode",
            "type": {
              "defined": {
                "name": "authorityMode"
              }
            }
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "rulesHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "endTs",
            "type": "i64"
          },
          {
            "name": "observationTs",
            "type": "i64"
          },
          {
            "name": "oracleMembers",
            "type": {
              "array": [
                "pubkey",
                3
              ]
            }
          },
          {
            "name": "appealAuthority",
            "type": "pubkey"
          },
          {
            "name": "quorum",
            "type": "u8"
          },
          {
            "name": "yesVotes",
            "type": "u8"
          },
          {
            "name": "noVotes",
            "type": "u8"
          },
          {
            "name": "abstentions",
            "type": "u8"
          },
          {
            "name": "proposedOutcome",
            "type": {
              "defined": {
                "name": "outcomeChoice"
              }
            }
          },
          {
            "name": "proposedAt",
            "type": "i64"
          },
          {
            "name": "finalOutcome",
            "type": {
              "defined": {
                "name": "outcomeChoice"
              }
            }
          },
          {
            "name": "challengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "challengeDeadline",
            "type": "i64"
          },
          {
            "name": "initialVoteWindowSeconds",
            "type": "i64"
          },
          {
            "name": "initialVoteDeadline",
            "type": "i64"
          },
          {
            "name": "appealWindowSeconds",
            "type": "i64"
          },
          {
            "name": "appealDeadline",
            "type": "i64"
          },
          {
            "name": "challengeBondMicro",
            "type": "u64"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "marketStatus"
              }
            }
          },
          {
            "name": "settled",
            "type": "bool"
          },
          {
            "name": "settledAt",
            "type": "i64"
          },
          {
            "name": "upstreamWinningSide",
            "type": "u8"
          },
          {
            "name": "isQaMarket",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          }
        ]
      }
    },
    {
      "name": "marketStatus",
      "docs": [
        "Frozen on-chain MarketRecord lifecycle status enum (spec v3.1 section 6.1 & 6.3).",
        "OPEN/AWAITING_EVIDENCE/VOTING sub-stages are derived from chain clock + timestamps.",
        "NEVER reorder variants after Part 04 deployment (Borsh assigns 0..=6 in declaration order)."
      ],
      "repr": {
        "kind": "rust"
      },
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "open"
          },
          {
            "name": "proposed"
          },
          {
            "name": "disputed"
          },
          {
            "name": "reviewed"
          },
          {
            "name": "escalated"
          },
          {
            "name": "finalized"
          },
          {
            "name": "settled"
          }
        ]
      }
    },
    {
      "name": "outcomeChoice",
      "docs": [
        "Frozen binary outcome + abstention representation used by votes, proposals, and final outcomes.",
        "`Yes` (1) and `No` (2) match PREDICT's stored `Market.winning_side` convention;",
        "PREDICT `resolve_market` CPI explicitly translates `Yes -> 0`, `No -> 1`."
      ],
      "repr": {
        "kind": "rust"
      },
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "unset"
          },
          {
            "name": "yes"
          },
          {
            "name": "no"
          },
          {
            "name": "unknown"
          }
        ]
      }
    },
    {
      "name": "protocolConfig",
      "docs": [
        "Global protocol configuration singleton PDA (`[b\"protocol_config\"]`).",
        "Admin can update prospective defaults/pauses, but can NEVER arbitrarily resolve markets."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "attester",
            "type": "pubkey"
          },
          {
            "name": "appealAuthority",
            "type": "pubkey"
          },
          {
            "name": "treasuryWallet",
            "type": "pubkey"
          },
          {
            "name": "treasuryCollateralAta",
            "type": "pubkey"
          },
          {
            "name": "upstreamProgram",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "tokenProgram",
            "type": "pubkey"
          },
          {
            "name": "authorityMode",
            "type": {
              "defined": {
                "name": "authorityMode"
              }
            }
          },
          {
            "name": "creationPaused",
            "type": "bool"
          },
          {
            "name": "minChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "maxChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultInitialVoteWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultAppealWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultChallengeBondMicro",
            "type": "u64"
          },
          {
            "name": "maxAuthorityFundLamports",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          }
        ]
      }
    },
    {
      "name": "updateConfigArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "attester",
            "type": "pubkey"
          },
          {
            "name": "appealAuthority",
            "type": "pubkey"
          },
          {
            "name": "treasuryWallet",
            "type": "pubkey"
          },
          {
            "name": "treasuryCollateralAta",
            "type": "pubkey"
          },
          {
            "name": "creationPaused",
            "type": "bool"
          },
          {
            "name": "minChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "maxChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultChallengeWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultInitialVoteWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultAppealWindowSeconds",
            "type": "i64"
          },
          {
            "name": "defaultChallengeBondMicro",
            "type": "u64"
          },
          {
            "name": "maxAuthorityFundLamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "upsertAgentAttestationArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "wallet",
            "type": "pubkey"
          },
          {
            "name": "identityHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "registryCommitment",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "capabilityMask",
            "type": "u32"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "revision",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
