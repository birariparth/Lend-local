# Lend-local
# LendLocal – Rent More, Own Less.

**A Peer-to-Peer Rental Marketplace for Local Communities**

LendLocal is a web-based peer-to-peer rental marketplace that connects people who want to rent everyday items with people who have items available to lend. The platform aims to make renting affordable, convenient, and accessible while encouraging resource sharing within local communities.

Instead of purchasing items that may only be needed occasionally, users can rent them from people nearby, helping reduce unnecessary purchases and promote a more sustainable way of living.

---

## Live Demo

**Explore LendLocal:** https://lendlocal-yjbx.onrender.com

Experience the peer-to-peer rental marketplace, browse available listings, and explore the platform's features.

*Note: The application is hosted on Render's free tier, so the initial loading time may vary.*

## About the Project

LendLocal is designed around the idea that not everything needs to be owned.

From electronics and cameras to household essentials, many useful items remain unused for long periods. LendLocal provides a platform where owners can list these items for rent, while customers can discover and rent what they need.

Initially focused on the Pune community, LendLocal aims to encourage neighbourhood-level sharing and make better use of existing resources.

## Key Features

### 1. Peer-to-Peer Rental Marketplace
- Connects lenders and customers through a single platform.
- Allows registered lenders to list their items for rent.
- Enables customers to explore available rental products.

### 2. Item Listings
- Add products with names, categories, descriptions, and rental prices.
- Upload product images.
- View item availability and rental status.

### 3. Smart Product Discovery
- Search for items by name.
- Browse products through categories.
- Explore top-rated listings.
- Discover affordable rentals under ₹300.
- Sort products by price, newest listings, ratings, and proximity.

### 4. Rental Management
- View rental details before booking.
- Add products to the cart.
- Manage rental activities through dedicated pages.
- Track item availability through Available, Rented, and Reserved statuses.

### 5. Lender Profiles and Ratings
- Dedicated lender accounts.
- UPI ID registration for lenders.
- Customer ratings and reviews for products and lenders.
- Helps build trust within the rental community.

### 6. AI Integration
The project also explores AI-powered capabilities to improve the overall platform experience and introduce intelligent features.

---

## Technology Stack

| Component | Technologies |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| UI Styling | Tailwind CSS |
| Icons | Google Material Symbols |
| Backend | Node.js, Express.js |
| Database | MySQL |
| Authentication | bcrypt |
| AI / ML | Python |
| Version Control | Git and GitHub |

## Project Structure

```text
LendLocal/
│
├── Public/
│   ├── css/
│   ├── js/
│   ├── images/
│   └── *.html
│
├── chatbot/
│
├── ml/
│
├── server.js
├── package.json
├── package-lock.json
├── .gitignore
└── README.md
```

*The structure above represents the main application components; your actual folder structure may differ.*

---

## Getting Started

Follow these steps to run the project locally.

### Prerequisites

Make sure you have installed:

- Node.js
- npm
- MySQL
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/YOUR_USERNAME/LendLocal.git
```

### 2. Navigate to the Project Directory

```bash
cd LendLocal
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Configure Environment Variables

Create a `.env` file in the root directory and configure your database connection.

```env
PORT=3000
DB_HOST=localhost
DB_USER=your_database_username
DB_PASSWORD=your_database_password
DB_NAME=lendlocal
```

Add any additional environment variables required by your application.

**Important:** Never upload your `.env` file or expose database credentials and API keys on GitHub.

### 5. Configure the Database

- Start your MySQL server.
- Create the required database.
- Import the project's database schema.
- Configure the database credentials in `.env`.

### 6. Start the Application

```bash
node server.js
```

Open your browser and navigate to:

```text
http://localhost:3000
```

---

## Project Goals

- Encourage sustainable consumption through reuse and sharing.
- Make everyday products more affordable and accessible.
- Help individuals generate value from unused possessions.
- Build trust through ratings and reviews.
- Promote a community-driven rental ecosystem.

## Future Scope

Some potential enhancements include:

- AI-powered rental recommendations.
- Location-based product discovery.
- Integrated payment gateway.
- Real-time rental notifications.
- Enhanced lender verification.
- Improved rental analytics and demand prediction.

---

## Vision

**Why buy when you can borrow?**

LendLocal envisions a community where resources are shared rather than underutilized, making everyday living more affordable, accessible, and sustainable.

---

**Built with the idea of sharing more and owning less.**
