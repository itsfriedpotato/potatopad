# AF-86 item 1: an approval written by `remeasure.approve`

`portal9-deploy-config.json` is a copy of `docs/portal9/deploy/portal9-deploy-config.json` (2026-10-17);
`portal9-deploy-config.approval.json` is what `tools/deploy-config/remeasure.py approve` wrote for it (`--by M`,
`--baseline` the same file, `now` 2026-10-17T00:00:00Z). `test/deploy/AuditFinalGates.t.sol`
`test_AF_86_remeasureApprovalPassesTheForgeGate` loads both through `_requireApprovedConfig`;
`tools/deploy-config/test_remeasure.py` `test_AF_86_the_forge_fixture_is_remeasure_approve_output` proves the approval
is still that tool's output. Test-only: never the deploy's config or approval. To regenerate:

    python3 -c 'import sys; sys.path.insert(0, "tools/deploy-config"); import remeasure as rm, json; \
      F = "contracts-portal9/test/deploy/fixtures/af86-approval"; a = F + "/portal9-deploy-config.approval.json"; \
      json.dump({"sha256": None}, open(a, "w")); c = F + "/portal9-deploy-config.json"; \
      rm.approve(c, a, "M", baseline_path=c, now="2026-10-17T00:00:00Z")'
