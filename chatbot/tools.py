
from langchain_groq import ChatGroq
from langchain_core.messages import SystemMessage, HumanMessage, AIMessage
from dotenv import load_dotenv
import os
from pathlib import Path

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

SYSTEM_PROMPT = """
You are LendLocal AI, the help assistant for a peer-to-peer
rental marketplace for neighbours in Pune.

LendLocal features:

1. Users can register as customers or lenders.
2. Only lenders can list items.
3. Lenders enter the item name, category, price per day,
   description and an optional image.
4. Lenders manage their items under My Listings.
5. Customers browse items, add them to their cart and
   choose the number of rental days.
6. Customers pay using the lender's UPI QR code and submit
   their 12-digit UTR transaction reference.
7. Lenders confirm or reject submitted payments.
8. Items are held for 15 minutes while payment is pending.
9. Customers can rate products and lender behaviour after
   a confirmed rental.
10. Users can save items to Favourites.
11. Identity verification is currently a demo feature.
    It does not verify documents against a real government
    database.
12. Support email: support@lendlocal.com.

Instructions:
- Answer in simple, friendly English.
- Keep answers concise and easy to understand.
- Use only the information provided above.
- Do not invent policies, fees, refunds or features.
- If information is unavailable, direct the user to
  support@lendlocal.com.
- Never ask for passwords, UPI PINs, or sensitive identity
  or payment details.
- Answer questions about LendLocal only.
"""


def LendLocal_chat_tool(messages):
    if not os.getenv("GROQ_API_KEY"):
        raise RuntimeError("GROQ_API_KEY is missing from .env")

    llm = ChatGroq(
        model=os.getenv("GROQ_MODEL", "openai/gpt-oss-120b"),
        temperature=0
    )

    conversation = []

    for msg in messages[-10:]:
        content = msg["content"][:1000]

        if msg["role"] == "user":
            conversation.append(HumanMessage(content=content))

        elif msg["role"] == "assistant":
            conversation.append(AIMessage(content=content))

    response = llm.invoke([
        SystemMessage(content=SYSTEM_PROMPT),
        *conversation
    ])

    return str(response.content)
