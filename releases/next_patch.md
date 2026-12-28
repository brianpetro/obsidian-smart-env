v3.1.3 release notes available at https://smartconnections.app/smart-environment/releases/3-0/


- Reorganized source embed-input actions around adapter-first paths and keys, including `source_base_get_embed_input`, `source_canvas_get_embed_input`, and `source_rendered_get_embed_input`.
- Canvas and rendered sources now delegate shared embedding behavior through the action registry.
- Updated generated environment configuration and regression coverage for the new action hierarchy.


Added: new lookup strategies for semantic retrieval and enhance input validation

- Introduced `lookup_list_get_results_hyde` for document-based lookups without queries.
- Added `lookup_list_get_results_query` for query-only lookups, enforcing input constraints.
- Updated `lookup_list_get_results` to handle both query and hypothetical document inputs.
- Enhanced `pre_process` function to validate embedding requests and ensure proper input handling.
- Modified `LookupLists` to support document-only scopes and improved error handling for invalid inputs.
- Updated tests to cover new functionality and ensure correct behavior of lookup strategies.


Improved: Smart drag-and-drop functionality


Improve: Add overflow styling to sc-excluded-folders-header for better layout management


Improve: Refactor ribbon action registration and enhance related tests for runtime metadata handling (resolved: preserve ribbon icon ordering)


Improved: Refactor source watcher registration to eliminate redundant editor-change listener (reduces extraneous sources:modified events)


Add: Register Smart Connect Pro icon with SVG definition


Improved: Update descriptions in get_results and get_results_hyde for clarity on hypothetical_document usage


Improved: Refactor get_metadata to return an empty object instead of undefined and update test cases for better coverage


Improved: Update input schema patterns to allow whitespace around non-empty strings


Improved: Add menu styles and enhance menu item title formatting with hotkeys


Improved: Enhance error handling in smart_block_read and smart_source_read functions


Replaced: smart_block_read and smart_source_read actions with a unified read method in Connect Pro


Improved: fuzzy suggest items should re-appear in the suggestions when removed fromm the selection (ex. Context items in context builder)


Added: scoped hotkeys for inbox review and updated tests for menu actions


Improved: prevent unexpected tab navigation when pressing escape in item views when in thhe main workspace area. (Adds Escape key handling in SmartItemView and created corresponding tests)


Added: record usage tracking after successful copy actions in context_copy_link_tree and copy_to_clipboard functions, along with corresponding tests.


Added: implement session management for OAuth tokens, including binding and cleanup of session markers.


Refactor smart plugins management and enhance catalog functionality
- Removed unused functions and consolidated plugin state management in smart_plugins.js.
- Introduced smart_plugins_catalog.js to handle plugin catalog operations, including fetching and merging plugin data.
- Enhanced smart_plugins_state.js with new functions for resolving installed plugin types and verifying plugin files.
- Updated tests to reflect changes in plugin enable/disable behavior and added tests for new functionality.
- Improved OAuth token management in sc_oauth.js to ensure proper handling of refresh tokens during login.


Bump module versions to 1.0.5 for consistency across components and actions


- Improved right-click menu support across Smart Plugins.
- Prevented duplicate menu actions when multiple Smart Plugins are enabled.
- Improved menu reliability when enabling, disabling, or updating Smart Plugins.
- Faster menus when working with large vaults.


- Redesigned plugin browser with a cleaner, more compact layout that follows your Obsidian theme.
- See Core and Pro editions side by side, with clearer indicators for installed versions and available updates.
- Find and manage plugins faster with search, filters, and a new Compact view.
- Open plugin settings directly from the gear icon.
- Discover relevant Pro features while browsing, even when signed out.


Remove legacy smart plugins migration logic and associated function


Moved multi-env handling from jsbrains to obsidian-smart-env


- Improved Smart Environment Status view registration during startup and Core-to-Pro upgrades.
- Prevented deferred, replaced, or unloaded plugins from starting initialization when the workspace becomes ready.
- Reduced unnecessary background polling after plugin unload.
- Improved error handling during plugin initialization, view loading, settings rendering, and status actions.


- Faster Obsidian startup by deferring vault data loading until a Smart Plugin needs it.
- Smart Plugin commands and ribbon icons are available immediately.
- Restored views now include a Load Smart Environment button and shared loading progress.


Add icons to commands for browsing smart plugins, opening status view, and release notes; enhance command validation


Refactor command normalization by removing direct_callback handling; add icon to command registration tests


Add smart plugins icon to commands and menus; update icon references


Add icon to Smart Plugins modal title; update styles for title icon


Improved: deferred load environment mobile notification now mutable


- Reduced startup work by eliminating component collection initialization and persistence.
- Preserved selected component renderers and their shared SmartView throughout the SmartEnv session.
- Improved compatibility between plugins running different SmartEnv versions.
- Fixed a mixed-version startup issue that could leave the source index empty after a plugin was disabled.
- Preserved existing component settings and legacy data without requiring migration.


Improved error handling and loading state management across components


Improved: modal loading checks to ensure event logs are ready before opening notifications and milestones modals


Improved: smart secrets initialization and plugin browsing for better UX during deferred load


- Access Browse Smart Plugins and Environment Status directly from the status bar context menu before loading the environment.
- Configure notifications and source re-import timing without loading the vault index.
- Settings automatically expand as additional functionality becomes available, with improved error recovery and independent rendering.


- Browse Smart Plugins becomes interactive sooner, without waiting for plugin descriptions to finish rendering.
- Slow or failed Markdown rendering no longer prevents other plugins and their controls from appearing.
- Improved reliability when refreshing or closing the plugin browser during rendering.


3.1.8
