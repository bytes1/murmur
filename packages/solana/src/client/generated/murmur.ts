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
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Murmur governance and PREDICT pm-AMM CPI prototype (Part 02 authority spike)"
  },
  "instructions": [
    {
      "name": "createMarketPdaSpike",
      "docs": [
        "Part 02 authority CPI spike:",
        "Funds a per-market zero-data System Program-owned PDA and CPIs PREDICT `initialize_market`."
      ],
      "discriminator": [
        226,
        191,
        148,
        215,
        187,
        248,
        233,
        141
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "marketAuthority",
          "docs": [
            "Per-market zero-data System Program-owned signer PDA."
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
                "path": "marketSeed"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "collateralMint",
          "address": "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"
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
          "name": "predictProgram",
          "address": "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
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
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "rent",
          "address": "SysvarRent111111111111111111111111111111111"
        }
      ],
      "args": [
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
          "name": "name",
          "type": "string"
        },
        {
          "name": "initialPriceBps",
          "type": "u16"
        },
        {
          "name": "authorityFundLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "resolveMarketPdaSpike",
      "docs": [
        "Part 02 authority CPI spike:",
        "Resolves a PDA-owned PREDICT market via `invoke_signed` after expiry.",
        "`winning_side`: 0 = Side::Yes (sets Market.winning_side = 1), 1 = Side::No (sets = 2)."
      ],
      "discriminator": [
        203,
        141,
        44,
        70,
        34,
        68,
        0,
        78
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "marketAuthority",
          "docs": [
            "Per-market zero-data System Program-owned signer PDA."
          ],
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
                "path": "marketSeed"
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "predictProgram",
          "address": "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
        }
      ],
      "args": [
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
          "name": "winningSide",
          "type": "u8"
        }
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidMarketName",
      "msg": "Market name must be 1..=64 UTF-8 bytes"
    },
    {
      "code": 6001,
      "name": "invalidInitialPrice",
      "msg": "Initial price must be 0 or 100..=9900 bps"
    },
    {
      "code": 6002,
      "name": "invalidFundingAmount",
      "msg": "Authority funding lamports out of bounded range"
    },
    {
      "code": 6003,
      "name": "invalidWinningSide",
      "msg": "Winning side must be 0 (Yes) or 1 (No)"
    }
  ]
};
