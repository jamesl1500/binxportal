"""The accounts an agency commonly needs access to, and how a client grants it.

Code-defined, like billing's plan catalog: the wording changes when a platform
moves its menus, which should never need a migration. Every route here lets
the owner give access under the agency's *own* login, so nobody shares a
password. The steps follow each platform's help page (``help_url``), which is
also linked for the client in case a menu has moved since.
"""

from __future__ import annotations

from dataclasses import dataclass

GROUP_SOCIAL = "Social media"
GROUP_GOOGLE = "Google"
GROUP_WEBSITE = "Website and hosting"
GROUP_OTHER = "Everything else"

PLATFORM_OTHER = "other"


@dataclass(frozen=True)
class AccessPlatform:
    key: str
    name: str
    group: str
    # What the client enters on the platform: the label over the agency's own
    # detail, e.g. "Business portfolio ID".
    grant_label: str
    # Tells staff where to find that detail.
    grant_help: str
    steps: tuple[str, ...]
    removal_steps: tuple[str, ...]
    help_url: str | None = None


_EMAIL = "Email to invite"
_GOOGLE_EMAIL_HELP = "The Google account your team will use."
_TEAM_EMAIL_HELP = "The email address your team will sign in with."

_CATALOG: tuple[AccessPlatform, ...] = (
    AccessPlatform(
        key="meta",
        name="Facebook and Instagram",
        group=GROUP_SOCIAL,
        grant_label="Business portfolio ID",
        grant_help="In Meta Business settings, under Business portfolio info.",
        steps=(
            "Open business.facebook.com/settings and choose your business.",
            "Under Users, choose Partners, then Add, then “Give a partner access to your assets”.",
            "Paste the business portfolio ID shown here.",
            "Choose the Pages, Instagram accounts and ad accounts to share, and what we can do with each, then save.",
        ),
        removal_steps=(
            "Open business.facebook.com/settings and choose your business.",
            "Under Users, choose Partners and select us.",
            "Remove the partner and confirm.",
        ),
        help_url="https://www.facebook.com/business/help",
    ),
    AccessPlatform(
        key="linkedin",
        name="LinkedIn Page",
        group=GROUP_SOCIAL,
        grant_label="Person to add",
        grant_help="The name or LinkedIn profile link of the teammate who will manage the Page.",
        steps=(
            "Open your LinkedIn Page as a super admin.",
            "Choose Settings in the left menu, then Manage admins.",
            "Choose Add admin and search for the person shown here. They may need to follow your Page first.",
            "Pick a role (Content admin is enough for posting) and save.",
        ),
        removal_steps=(
            "Open your LinkedIn Page as a super admin.",
            "Choose Settings, then Manage admins.",
            "Find the person shown here and remove them.",
        ),
        help_url="https://www.linkedin.com/help/linkedin/answer/a569144/",
    ),
    AccessPlatform(
        key="tiktok",
        name="TikTok",
        group=GROUP_SOCIAL,
        grant_label="Business Center ID",
        grant_help="Shown in your TikTok Business Center.",
        steps=(
            "Open TikTok Business Center as an admin.",
            "Choose Partners, then Add partner. In some accounts Partners is under Users.",
            "Paste the Business Center ID shown here.",
            "Choose the accounts to share and what we can do with each, then confirm.",
        ),
        removal_steps=(
            "Open TikTok Business Center as an admin.",
            "Choose Partners and select us.",
            "Remove the partner and confirm.",
        ),
        help_url="https://ads.tiktok.com/help/article/invite-partners-into-tiktok-business-center?lang=en",
    ),
    AccessPlatform(
        key="youtube",
        name="YouTube channel",
        group=GROUP_SOCIAL,
        grant_label=_EMAIL,
        grant_help=_GOOGLE_EMAIL_HELP,
        steps=(
            "Open YouTube Studio (studio.youtube.com).",
            "Choose Settings, then Permissions, then Invite.",
            "Enter the email shown here and choose a role. Editor is enough for uploading videos.",
            "Choose Done, then Save. The invitation lasts 30 days.",
        ),
        removal_steps=(
            "Open YouTube Studio (studio.youtube.com).",
            "Choose Settings, then Permissions.",
            "Find the email shown here, remove its access and save.",
        ),
        help_url="https://support.google.com/youtube/answer/9481328",
    ),
    AccessPlatform(
        key="google_ads",
        name="Google Ads",
        group=GROUP_GOOGLE,
        grant_label=_EMAIL,
        grant_help=_GOOGLE_EMAIL_HELP,
        steps=(
            "Open Google Ads (ads.google.com).",
            "Choose Admin, then Access and security.",
            "Choose the plus button and enter the email shown here.",
            "Choose an access level (Standard is enough for running campaigns) and send the invitation.",
        ),
        removal_steps=(
            "Open Google Ads (ads.google.com).",
            "Choose Admin, then Access and security.",
            "Find the email shown here and choose Remove access.",
        ),
        help_url="https://support.google.com/google-ads/answer/6372672",
    ),
    AccessPlatform(
        key="google_analytics",
        name="Google Analytics",
        group=GROUP_GOOGLE,
        grant_label=_EMAIL,
        grant_help=_GOOGLE_EMAIL_HELP,
        steps=(
            "Open Google Analytics (analytics.google.com) and choose Admin.",
            "Choose Property access management. Use Account access management to share every property.",
            "Choose the plus button, then Add users, and enter the email shown here.",
            "Choose a role (Editor if we set things up for you, Viewer for reports only) and add.",
        ),
        removal_steps=(
            "Open Google Analytics (analytics.google.com) and choose Admin.",
            "Choose the same access management page you used to add us.",
            "Find the email shown here and remove it.",
        ),
        help_url="https://support.google.com/analytics/answer/9305788",
    ),
    AccessPlatform(
        key="google_business_profile",
        name="Google Business Profile",
        group=GROUP_GOOGLE,
        grant_label=_EMAIL,
        grant_help=_GOOGLE_EMAIL_HELP,
        steps=(
            "Search Google for your business while signed in as its owner, to open your profile.",
            "Choose the More menu, then Business Profile settings, then People and access.",
            "Choose Add and enter the email shown here.",
            "Choose Manager and send the invitation.",
        ),
        removal_steps=(
            "Open your Business Profile, then Business Profile settings, then People and access.",
            "Select the email shown here.",
            "Remove the person and confirm.",
        ),
        help_url="https://support.google.com/business/answer/3403100",
    ),
    AccessPlatform(
        key="google_search_console",
        name="Google Search Console",
        group=GROUP_GOOGLE,
        grant_label=_EMAIL,
        grant_help=_GOOGLE_EMAIL_HELP,
        steps=(
            "Open Google Search Console (search.google.com/search-console) and choose your website.",
            "Choose Settings, then Users and permissions.",
            "Choose Add user and enter the email shown here.",
            "Choose Full and add.",
        ),
        removal_steps=(
            "Open Google Search Console and choose your website.",
            "Choose Settings, then Users and permissions.",
            "Find the email shown here and remove its access.",
        ),
        help_url="https://support.google.com/webmasters/answer/7687615",
    ),
    AccessPlatform(
        key="google_tag_manager",
        name="Google Tag Manager",
        group=GROUP_GOOGLE,
        grant_label=_EMAIL,
        grant_help=_GOOGLE_EMAIL_HELP,
        steps=(
            "Open Google Tag Manager (tagmanager.google.com) and choose Admin.",
            "In the Account column, choose User Management.",
            "Choose the plus button, then Add users, and enter the email shown here.",
            "Give us Publish access to your website's container and send the invitation.",
        ),
        removal_steps=(
            "Open Google Tag Manager (tagmanager.google.com) and choose Admin.",
            "In the Account column, choose User Management.",
            "Find the email shown here and remove it.",
        ),
        help_url="https://support.google.com/tagmanager/answer/6107011",
    ),
    AccessPlatform(
        key="wordpress",
        name="WordPress",
        group=GROUP_WEBSITE,
        grant_label=_EMAIL,
        grant_help=_TEAM_EMAIL_HELP,
        steps=(
            "Sign in to your WordPress dashboard. It's usually your website address followed by /wp-admin.",
            "Choose Users, then Add New.",
            "Enter the email shown here, and use it as the username too if you're asked for one.",
            "Choose a role (Administrator if we look after the site, Editor for content only) and add the user. "
            "WordPress emails us, so there's no password to send.",
        ),
        removal_steps=(
            "Sign in to your WordPress dashboard.",
            "Choose Users and find the email shown here.",
            "Choose Delete. If you're asked about our content, attribute it to yourself so that nothing is lost.",
        ),
        help_url="https://learn.wordpress.org/lesson/user-management/",
    ),
    AccessPlatform(
        key="shopify",
        name="Shopify",
        group=GROUP_WEBSITE,
        grant_label="Request will come from",
        grant_help="Your agency's name or email on Shopify, so they recognise the request.",
        steps=(
            "In your Shopify admin, choose Settings, then Users, then Security.",
            "Copy the 4-digit collaborator request code and send it to us in Messages. It isn't a password.",
            "We'll use it to send you an access request.",
            "Go back to Settings, then Users, open our request and choose Accept request.",
        ),
        removal_steps=(
            "In your Shopify admin, choose Settings, then Users.",
            "Open our collaborator account.",
            "Remove it and confirm.",
        ),
        help_url="https://help.shopify.com/en/manual/your-account/users/security/collaborator-accounts",
    ),
    AccessPlatform(
        key="godaddy",
        name="GoDaddy",
        group=GROUP_WEBSITE,
        grant_label=_EMAIL,
        grant_help=_TEAM_EMAIL_HELP,
        steps=(
            "Sign in to GoDaddy and open the Delegate Access page in your account settings.",
            "Choose to invite someone, and enter our name and the email shown here.",
            "Choose the access level we need and send the invitation. It lasts about two days.",
        ),
        removal_steps=(
            "Sign in to GoDaddy and open the Delegate Access page in your account settings.",
            "Find us under the people who can access your account.",
            "Remove our access and confirm.",
        ),
        help_url="https://www.godaddy.com/help/invite-a-delegate-to-access-my-godaddy-account-12376",
    ),
    AccessPlatform(
        key="cloudflare",
        name="Cloudflare",
        group=GROUP_WEBSITE,
        grant_label=_EMAIL,
        grant_help=_TEAM_EMAIL_HELP,
        steps=(
            "Sign in to Cloudflare and open the Members page for your account.",
            "Choose Invite members and enter the email shown here.",
            "Choose which websites we can manage and our role, then send the invitation.",
        ),
        removal_steps=(
            "Sign in to Cloudflare and open the Members page for your account.",
            "Find the email shown here and open its menu.",
            "Choose Remove member and confirm.",
        ),
        help_url="https://developers.cloudflare.com/fundamentals/manage-members/manage/",
    ),
    AccessPlatform(
        key="hosting",
        name="Other web host or domain",
        group=GROUP_WEBSITE,
        grant_label=_EMAIL,
        grant_help=_TEAM_EMAIL_HELP,
        steps=(
            "Sign in to your web host or domain company.",
            "Look in the account settings for Users, Team, Delegates or Shared access.",
            "Invite the email shown here.",
            "If you can't find a way to add someone, message us and we'll help. Please don't send your password.",
        ),
        removal_steps=(
            "Sign in to your web host or domain company.",
            "Open the page where you added us.",
            "Remove the email shown here.",
        ),
    ),
    AccessPlatform(
        key="mailchimp",
        name="Mailchimp",
        group=GROUP_OTHER,
        grant_label=_EMAIL,
        grant_help=_TEAM_EMAIL_HELP,
        steps=(
            "Sign in to Mailchimp, choose your profile icon, then Account & billing.",
            "Open the Settings menu and choose Users.",
            "Choose Invite A User and enter the email shown here.",
            "Choose a user type (Manager is enough for sending campaigns) and send the invitation.",
        ),
        removal_steps=(
            "In Mailchimp, choose your profile icon, then Account & billing.",
            "Open the Settings menu and choose Users.",
            "Find the email shown here and revoke its access.",
        ),
        help_url="https://mailchimp.com/help/manage-user-levels-in-your-account/",
    ),
    AccessPlatform(
        key=PLATFORM_OTHER,
        name="Something else",
        group=GROUP_OTHER,
        grant_label="Person or email to add",
        grant_help="Whatever the client needs in order to add your team.",
        steps=(
            "Sign in to the account and open its settings.",
            "Look for Users, Team, Members or Permissions.",
            "Add the person or email shown here.",
            "If you can't find a way to add someone, message us and we'll help. Please don't send your password.",
        ),
        removal_steps=(
            "Sign in to the account and open the page where you added us.",
            "Remove the person or email shown here.",
        ),
    ),
)

PLATFORMS: dict[str, AccessPlatform] = {platform.key: platform for platform in _CATALOG}


def platform_for(key: str) -> AccessPlatform:
    """The catalog entry for ``key``. An item whose platform has since left
    the catalog still opens, with the general instructions."""
    return PLATFORMS.get(key, PLATFORMS[PLATFORM_OTHER])
