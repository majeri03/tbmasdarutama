async function main() {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const users = await prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true }
    });
    console.log('Connected to DB successfully!');
    console.log('Users found:', users);

    const customerCount = await prisma.customer.count();
    const productCount = await prisma.product.count();
    const saleCount = await prisma.sale.count();
    const debtCount = await prisma.customerDebt.count();
    const doCount = await prisma.deliveryOrder.count();

    console.log({ customerCount, productCount, saleCount, debtCount, doCount });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => console.error('Error:', e));
