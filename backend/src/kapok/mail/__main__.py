"""Sends a test email, to check the setup (deploy/README.md, "Email"):
`python -m kapok.mail <address>`. Outside production it only goes to the log."""

import asyncio
import logging
import sys
from email.message import EmailMessage

from kapok.config import get_settings
from kapok.mail.sender import get_mailer


async def send_test(address: str) -> None:
    settings = get_settings()
    message = EmailMessage()
    message["From"] = settings.mail_from
    message["To"] = address
    message["Subject"] = "kapok test email"
    message["Auto-Submitted"] = "auto-generated"
    message.set_content("If you can read this, kapok can send emails.")
    await get_mailer().send(message)


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("usage: python -m kapok.mail <address>")
    logging.basicConfig(level=logging.INFO)
    asyncio.run(send_test(sys.argv[1]))
    print("sent")


if __name__ == "__main__":
    main()
