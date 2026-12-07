-- Changes from Claude apply without approval by default (7 Dec 2026).
--
-- People should be able to work on their feeds from Claude alone. Before this,
-- every change from an assistant waited under Shop › API / MCP until a member
-- approved it on the website (accounts.mcp_auto_apply, migration 057, default
-- off). Claude already asks the person before it calls a write tool, so that is
-- the check; the approval queue stays as an option for agencies that want a
-- second person to look at changes.
--
-- The setting is turned on for every existing account too. Owners and admins
-- can still turn it off on Shop › API / MCP. It is deliberately not exposed as
-- an MCP tool, so an assistant can't switch its own check back off or on.
--
-- Changes already waiting stay pending; approve or reject them on the website.

ALTER TABLE accounts
  ALTER COLUMN mcp_auto_apply SET DEFAULT true;

UPDATE accounts SET mcp_auto_apply = true WHERE mcp_auto_apply = false;
