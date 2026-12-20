# Unique store names (registry) — real testnet record, 2026-12-20

Requested by the owner: a store name must be unique across all shops. Design and rules: `docs/spec.md` 7.12 and 8.6.4. Testnet only. Every hash below is a real transaction.

## Deployed
| What | Value |
|---|---|
| Registry contract | `CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB` (admin = sponsor `GDRUAWJP…Y7B6T`) |
| Registry wasm hash | `21554821479809478a8314439748c3fc22cec0b9ec014882be810298e2c40a70` (upload tx `9303f752f16dbf2b92d58fcd73a7b6bdbe4d232bd4aba2a50b7875e4ee02665f`, deploy tx `c99ea4eacd3be43211a40ac23197e800e70d3d4dd913ad259ce32b79d0b95dec`) |
| New treasury wasm hash | `180c51ac21d3ade6dc9eca10b3d056bd4f3f2b3c167b62a7f48a66a29fa2ca8a` (upload tx `7d90cb12a9149ee21e5fd921b16c111569e15710d378b8a69381dfdc763413be`); constructor `(owner, usdc, vault, params, name, registry)` |
| Legacy claim `Brew & Co.` → `CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB` | tx `df70b7ab13915ba01b9e8f4c428af5c9811b5cc9ef923d62a8d87107abb8d19d` |
| Legacy claim `PT Mencari Cinta Sejati` → `CCY3W4BTI4C625LIY7YNLXLLEBDOEWDMYDFIDF4CY2HVR3XVWCJZXCB3` | tx `2d21365f447ca9e478120b727cb09572ad65fd9280fc49ff6e1af8c5eed6467c` |

Before the e2e: `registry.is_taken("  BREW   & co. ")` = true, `owner_of("pt mencari cinta sejati")` = `CCY3W4…` (read-only simulations).

Existing treasuries on chain were not touched (old wasm, no registry call). The DB also has a 4th active shop, `CABNQBSP…` (owner `GCZFECYH…`), with the SAME name as `CCY3W4…` ("PT Mencari Cinta Sejati"): the registry already holds that name, so it could not be registered and stays unprotected (backend checks still treat the name as taken for NEW shops).

## Real run: `pnpm tsx scripts/e2e-name-registry.ts` (real backend code in-process; throwaway owner wallets)
Run 1 (partial, stopped by a wrong expectation in my script, found a real bug: the RPC reports a failed constructor only as `Error(Context, InvalidAction)`, so the race handling now re-checks the name): wallet A created treasury `CAHZZWLIRFMZMXUXQ3NC362DX7XBXBKCMCLNGBIRS4XL77H2YSEGKFWB`, deploy tx `c2053779c3491247e742b5f9d77dd0e0e3cd04cca11a7c99ec1a49cd71e3bd13` (name "Registry Test 114954" still held in the registry).

Run 2 (all checks passed):

```
# Unique store names, real testnet run 2026-12-20T11:51:48.337Z
registry CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB  treasury wasm 180c51ac21d3ade6dc9eca10b3d056bd4f3f2b3c167b62a7f48a66a29fa2ca8a  sponsor GDRUAWJPDMAQL6NFFBZOTWXIQCCFD4IXB3QAR4ZF55TYBUPMLL5Y7B6T  sponsor XLM before 9915.3086257

## 1. free name -> create succeeds, claim lands in the registry
PASS  GET /names/check "Registry Test 115148" -> available
PASS  create for wallet A done
A: treasury CBLAMLKGCWDWY2OKUS2CBXXB2ZVAAM5YPLEBQJI4I2VJCMLNVNBJDVNV  fund null  deploy 6fe367a2d9e281723f229e7298222523541703d9f52e90d08576c6d467060469
PASS  registry.owner_of(name) = A's treasury
PASS  treasury.registry() = the registry
PASS  registry.name_of(treasury) = normalized name

## 2. duplicate (different case / spacing) is refused BEFORE the sponsor spends anything
PASS  GET /names/check "  REGISTRY   TEST   115148  " -> {available:false}, no owner data
PASS  POST /treasury/create duplicate -> 409 name_taken
PASS  sponsor balance unchanged, wallet B was not even funded

## 3. the contract itself refuses a duplicate (backend check bypassed with a blind NameChecker): the deploy fails at simulation, nothing is registered
PASS  deploy of a duplicate name fails at simulation: HostError: Error(Context, InvalidAction)
PASS  registry still maps the name to A (nothing changed)
PASS  no treasury exists at B's predicted id

## 4. rename: set_name to a free name moves the claim; the old name is free
PASS  POST /treasury/name (free name) -> unsigned xdr
A: set_name(Registry Test 115148 Renamed) tx 3a25c693c0da86a9184fef44031808cbb1c2dfafeff581e57aad18aade7fb04e
PASS  treasury.name() = new name
PASS  registry: old name is free
PASS  registry: new name -> A's treasury
PASS  GET /names/check old name -> available again

## 5. rename to a name that is taken is refused (backend 409; contract #10 when bypassed)
PASS  POST /treasury/name "Brew & Co." (legacy shop, registered by admin) -> 409 name_taken
PASS  set_name to a taken name fails at simulation: HostError: Error(Contract, #10)

## 6. the freed name can be used by another new shop
PASS  create for wallet B with the old name of A done
B: treasury CBOISRA6OGJK7IH2N2YFNL4QULBEPS5IKCT2A4WJ6Q4VYL5VNHLJMWUL  fund null  deploy 8b07acf4af827d7724edf16da947936fef49c4b6af05c9d7bf511921c56eee3a
PASS  registry.owner_of(old name) = B's treasury

sponsor XLM after 9909.6552131; spent in this run 5.6534 XLM
```

## Browser (Playwright, `pnpm test:web`, throwaway test wallet, real backend + registry)
- `names.spec.ts` T-NAME-15 passed: Register shows "Name already taken" for ` BREW   & co. ` (legacy claim) and disables the button, "Available" for a free name; the Settings rename dialog treats the shop's own name (any capitalisation) as fine, refuses `pt  mencari CINTA sejati`, enables the button for a free name.
- `create.spec.ts` (T-WEB-12) passed with the new wasm: a real treasury `CCXQUUTHZJYBTBZ5HQYHQU4QQLBLXAOQRX4R7QIBOCAFVWPQSOBN3SSB`, deploy tx `6df109ae92700eca9580b5e79c5051ea46f5ef7484edd29c16b318b085dfe6e7` (name claimed in the registry by the constructor).
- Full run with create: 29 passed, 1 failed (my spec first used the wallet that had just created a shop, fixed to the no-shop wallet); rerun with `--no-create`: 28 passed, 2 skipped (the create specs).

## Fees actually charged (sponsor)
| Tx | Fee |
|---|---|
| registry wasm upload | 3.40 XLM |
| registry deploy | 11.23 XLM |
| treasury wasm upload | 9.44 XLM |
| 2 legacy claims | 0.09 XLM each |
| first treasury deploy from the new wasm (run 1, A) | 31.40 XLM (one-off: rent for the new wasm/instance, paid by the first create) |
| later treasury deploys | 0.33 XLM each |
| funding of 3 throwaway wallets | 2.5 XLM each (7.5 XLM, left in those wallets) |

Sponsor balance 9973.46 → 9906.82 XLM: **about 66.6 XLM used in total** (incl. 10 XLM funding of 4 throwaway wallets and the Playwright create).

## Not proven
- A real wallet (Freighter) / Privy login in a browser with the new screens: Playwright used the test wallet. The signed `set_name` of a rename in the UI was not run in a browser (the e2e script signs it with a throwaway key).
- `registry.extend` is never called by the app: a name's storage entries expire if nothing writes to them for ~30 days (TTL is bumped on claim / rename only). A keeper/operator job to call `extend` is not built.
- Legacy treasuries renaming through the old wasm do not update the registry (spec 7.12).
- The `name_taken` race handling is covered by unit tests with a fake network, not by a real two-wallet race.
